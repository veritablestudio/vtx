import { describe, expect, it } from "vite-plus/test";
import type { Context, Resources } from "../../app/context.ts";
import { model } from "./model.service.ts";
import { costOf, MODELS, withPlainIds } from "./model.util.ts";

// Made-up keys: nothing here calls a provider.
const context: Context = { cwd: "/superbia" };
const resources: Resources = {
  folder: "/unused",
  bin: "/unused",
  parallelKey: undefined,
  keys: {
    anthropic: "a",
    openai: "b",
    google: "c",
    xai: "d",
    together: "e",
  },
};

describe("the cost of a call", () => {
  const prices = { input: 1, cacheWrite: 2, cacheRead: 0.5, output: 10 };
  const longPrompt = {
    overTokens: 1000,
    prices: { input: 2, cacheWrite: 4, cacheRead: 1, output: 20 },
  };

  it("counts each kind of token at its own price", () => {
    const tokens = { input: 100, cacheWrite: 200, cacheRead: 700, output: 10 };
    expect(costOf({ model: { prices, longPrompt }, tokens })).toBeCloseTo(
      0.00095,
      10,
    );
  });

  it("charges the long price for all of it, once the prompt is over", () => {
    const tokens = { input: 101, cacheWrite: 200, cacheRead: 700, output: 10 };
    expect(costOf({ model: { prices, longPrompt }, tokens })).toBeCloseTo(
      0.001902,
      10,
    );
  });
});

it("gives Claude ids it takes, the same in a call and its answer", () => {
  const asked = { toolCallId: "functions.read:0", toolName: "read" };
  const messages = withPlainIds({
    messages: [
      { role: "user", content: "Read it" },
      {
        role: "assistant",
        content: [{ type: "tool-call", ...asked, input: {} }],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            ...asked,
            output: { type: "text", value: "It" },
          },
        ],
      },
    ],
  });
  expect(messages).toMatchObject([
    { content: "Read it" },
    { content: [{ toolCallId: "functions_read_0" }] },
    { content: [{ toolCallId: "functions_read_0" }] },
  ]);
});

describe("the models", () => {
  it("connects every one under its provider's name for it", async () => {
    for (const { name, modelId } of MODELS) {
      const connected = await model.connect({
        resources,
        context,
        input: { name },
      });
      expect(connected).toMatchObject({ ok: true, value: { modelId } });
    }
  });

  it("lists only the ones with a key", async () => {
    const keys = {
      ...resources.keys,
      openai: undefined,
      google: "",
      xai: undefined,
      together: undefined,
    };
    const listed = await model.list({
      resources: { ...resources, keys },
      context,
      input: {},
    });
    expect(listed).toMatchObject({
      ok: true,
      value: [{ family: "claude" }, { family: "claude" }],
    });
  });

  it("says which key is missing", async () => {
    const keys = { ...resources.keys, xai: undefined };
    const connected = await model.connect({
      resources: { ...resources, keys },
      context,
      input: { name: "grok-4.7" },
    });
    expect(connected).toMatchObject({
      ok: false,
      error: { code: "keyMissing" },
    });
  });

  it("answers notFound for a model it doesn't know", async () => {
    const connected = await model.connect({
      resources,
      context,
      input: { name: "roger" },
    });
    expect(connected).toMatchObject({
      ok: false,
      error: { code: "modelNotFound" },
    });
  });
});
