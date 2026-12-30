import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { Context, Resources } from "../../app/context.ts";
import { thread } from "./thread.service.ts";

// Each run keeps its threads in its own temporary folder, never ~/.vtx.
const context: Context = { cwd: "/superbia" };
let resources: Resources;
beforeAll(async (): Promise<void> => {
  resources = {
    folder: await mkdtemp(join(tmpdir(), "vtx-")),
    bin: "/unused",
    parallelKey: undefined,
    keys: {
      anthropic: undefined,
      openai: undefined,
      google: undefined,
      xai: undefined,
      together: undefined,
    },
  };
});
afterAll(async (): Promise<void> => {
  await rm(resources.folder, { recursive: true });
});

async function newThread(): Promise<string> {
  const created = await thread.create({ resources, context, input: {} });
  if (!created.ok) {
    throw new Error(created.error.message);
  }
  return created.value.id;
}

describe("a thread", () => {
  it("gives back its messages in order", async () => {
    const id = await newThread();
    const question = { role: "user", content: "Red?\nOr blue?" } as const;
    const answer = { role: "assistant", content: "Blue." } as const;
    await thread.append({
      resources,
      context,
      input: { id, message: question },
    });
    await thread.append({ resources, context, input: { id, message: answer } });
    const messages = await thread.read({ resources, context, input: { id } });
    expect(messages).toEqual({ ok: true, value: [question, answer] });
  });

  it("finds this project's last one", async () => {
    const elsewhere = { cwd: "/rent" };
    expect(
      await thread.latest({ resources, context: elsewhere, input: {} }),
    ).toMatchObject({ ok: false, error: { category: "notFound" } });
    const older = await newThread();
    await newThread();
    await thread.create({ resources, context: elsewhere, input: {} });
    await new Promise((resolve): void => {
      setTimeout(resolve, 10); // so the file times differ
    });
    const message = { role: "user", content: "Back again" } as const;
    await thread.append({ resources, context, input: { id: older, message } });
    expect(await thread.latest({ resources, context, input: {} })).toEqual({
      ok: true,
      value: { id: older },
    });
  });

  it("answers notFound when there's no such thread", async () => {
    const missing = await thread.read({
      resources,
      context,
      input: { id: "rent" },
    });
    expect(missing).toMatchObject({
      ok: false,
      error: { category: "notFound" },
    });
  });

  it("carries on after a half-written line", async () => {
    const id = await newThread();
    const path = join(resources.folder, "threads", `${id}.jsonl`);
    await appendFile(path, '\n{"seq":2,"type":"mess');
    const message = { role: "user", content: "Still here?" } as const;
    await thread.append({ resources, context, input: { id, message } });
    const messages = await thread.read({ resources, context, input: { id } });
    expect(messages).toEqual({ ok: true, value: [message] });
  });
});
