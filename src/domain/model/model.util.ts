import type { ModelMessage } from "ai";
import type { Model, Prices, Tokens } from "./model.schema.ts";

// Every model vtx offers, with prices as of 2026-12-28. Adding one from
// these providers is one more entry: take its prices and context
// size from the provider's own pages, never from memory.
const MODELS: Array<Model> = [
  {
    name: "claude-sonnet-5-6",
    family: "claude",
    provider: "anthropic",
    modelId: "claude-sonnet-5-6",
    released: "2026-12-21",
    contextTokens: 1_000_000,
    seesImages: true,
    prices: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
    longPrompt: null,
  },
  {
    name: "claude-haiku-5-5",
    family: "claude",
    provider: "anthropic",
    modelId: "claude-haiku-5-5",
    released: "2026-10-07",
    contextTokens: 1_000_000,
    seesImages: true,
    prices: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
    longPrompt: {
      overTokens: 100_000,
      prices: { input: 0.5, cacheWrite: 0.625, cacheRead: 0.05, output: 2.5 },
    },
  },
  {
    name: "gpt-6.3-astra",
    family: "gpt",
    provider: "openai",
    modelId: "gpt-6.3-astra",
    released: "2026-12-11",
    contextTokens: 1_050_000,
    seesImages: true,
    prices: { input: 8, cacheWrite: 10, cacheRead: 0.4, output: 40 },
    longPrompt: {
      overTokens: 272_000,
      prices: { input: 16, cacheWrite: 20, cacheRead: 0.8, output: 60 },
    },
  },
  {
    name: "gpt-6.2-sol",
    family: "gpt",
    provider: "openai",
    modelId: "gpt-6.2-sol",
    released: "2026-11-17",
    contextTokens: 1_050_000,
    seesImages: true,
    prices: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
    longPrompt: {
      overTokens: 272_000,
      prices: { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 15 },
    },
  },
  {
    name: "gpt-6.1-terra",
    family: "gpt",
    provider: "openai",
    modelId: "gpt-6.1-terra",
    released: "2026-10-26",
    contextTokens: 1_050_000,
    seesImages: true,
    prices: { input: 1, cacheWrite: 1.25, cacheRead: 0.05, output: 5 },
    longPrompt: {
      overTokens: 272_000,
      prices: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 7.5 },
    },
  },
  {
    name: "gpt-6-luna",
    family: "gpt",
    provider: "openai",
    modelId: "gpt-6-luna",
    released: "2026-09-22",
    contextTokens: 1_050_000,
    seesImages: true,
    prices: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
    longPrompt: {
      overTokens: 272_000,
      prices: { input: 0.2, cacheWrite: 0.25, cacheRead: 0.02, output: 0.75 },
    },
  },
  {
    name: "gemini-4-carbon",
    family: "gemini",
    provider: "google",
    modelId: "gemini-4-carbon",
    released: "2026-11-10",
    contextTokens: 1_048_576,
    seesImages: true,
    prices: { input: 4, cacheWrite: 4, cacheRead: 0.2, output: 20 },
    longPrompt: null,
  },
  {
    name: "gemini-4-neon",
    family: "gemini",
    provider: "google",
    modelId: "gemini-4-neon",
    released: "2026-11-18",
    contextTokens: 1_048_576,
    seesImages: true,
    prices: { input: 3, cacheWrite: 3, cacheRead: 0.15, output: 15 },
    longPrompt: null,
  },
  {
    name: "gemini-helium",
    family: "gemini",
    provider: "google",
    modelId: "gemini-helium",
    released: "2026-12-18",
    contextTokens: 1_048_576,
    seesImages: true,
    prices: { input: 1.5, cacheWrite: 1.5, cacheRead: 0.075, output: 7.5 },
    longPrompt: null,
  },
  {
    name: "grok-4.7",
    family: "grok",
    provider: "xai",
    modelId: "grok-4.7",
    released: "2026-09-21",
    contextTokens: 500_000,
    seesImages: true,
    prices: { input: 2, cacheWrite: 2, cacheRead: 0.5, output: 6 },
    longPrompt: {
      overTokens: 200_000,
      prices: { input: 4, cacheWrite: 4, cacheRead: 1, output: 12 },
    },
  },
  {
    name: "deepseek-v4.1-flash",
    family: "deepseek",
    provider: "together",
    modelId: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
    released: "2026-12-14",
    contextTokens: 1_000_000,
    seesImages: false,
    prices: { input: 0.24, cacheWrite: 0.24, cacheRead: 0.0048, output: 0.96 },
    longPrompt: null,
  },
  {
    name: "glm-5.3-flash",
    family: "glm",
    provider: "together",
    modelId: "zai-org/GLM-5.3-Flash",
    released: "2026-08-26",
    contextTokens: 1_048_575,
    seesImages: false,
    prices: { input: 0.15, cacheWrite: 0.15, cacheRead: 0.03, output: 0.5 },
    longPrompt: null,
  },
  {
    name: "kimi-k3.1-pro",
    family: "kimi",
    provider: "together",
    modelId: "moonshotai/Kimi-K3.1-Pro",
    released: "2026-10-23",
    contextTokens: 1_048_576,
    seesImages: false,
    prices: { input: 2, cacheWrite: 2, cacheRead: 0.2, output: 10 },
    longPrompt: null,
  },
  {
    name: "qwen3.5-9b",
    family: "qwen",
    provider: "together",
    modelId: "Qwen/Qwen3.5-9B",
    released: "2026-02-23",
    contextTokens: 262_144,
    seesImages: false,
    prices: { input: 0.17, cacheWrite: 0.17, cacheRead: 0.17, output: 0.25 },
    longPrompt: null,
  },
];

// The most tokens we let a thread have: what the model takes, or where its price
// goes up, if that's sooner.
type LimitInput = { model: Pick<Model, "contextTokens" | "longPrompt"> };
function limitOf({ model }: LimitInput): number {
  const { contextTokens, longPrompt } = model;
  return Math.min(contextTokens, longPrompt?.overTokens ?? contextTokens);
}

// What one call cost, in dollars, at today's prices.
type CostInput = {
  model: Pick<Model, "prices" | "longPrompt">;
  tokens: Tokens;
};
function costOf({ model, tokens }: CostInput): number {
  const { longPrompt } = model;
  const prompt = tokens.input + tokens.cacheWrite + tokens.cacheRead;
  let prices: Prices = model.prices;
  if (longPrompt !== null && prompt > longPrompt.overTokens) {
    prices = longPrompt.prices;
  }
  const millionths =
    tokens.input * prices.input +
    tokens.cacheWrite * prices.cacheWrite +
    tokens.cacheRead * prices.cacheRead +
    tokens.output * prices.output;
  return millionths / 1_000_000;
}

// The messages with tool call ids Claude takes: letters, digits, _ and -.
// Kimi's look like "functions.read:0", so a thread that moves from it to
// Claude would be refused.
type PlainIdsInput = { messages: Array<ModelMessage> };
function withPlainIds({ messages }: PlainIdsInput): Array<ModelMessage> {
  return messages.map((message: ModelMessage): ModelMessage => {
    if (message.role === "assistant" && typeof message.content !== "string") {
      return { ...message, content: message.content.map(plainId) };
    }
    if (message.role === "tool") {
      return { ...message, content: message.content.map(plainId) };
    }
    return message;
  });
}

function plainId<Part extends { type: string }>(part: Part): Part {
  if (!("toolCallId" in part)) {
    return part;
  }
  const toolCallId = String(part.toolCallId).replaceAll(/[^\w-]/g, "_");
  return { ...part, toolCallId };
}

// The messages for a model that can't see images: a word where each one was.
type WithoutImagesInput = { messages: Array<ModelMessage> };
function withoutImages(input: WithoutImagesInput): Array<ModelMessage> {
  return input.messages.map((message: ModelMessage): ModelMessage => {
    if (message.role !== "tool") {
      return message;
    }
    const content = message.content.map((part): typeof part => {
      if (part.type !== "tool-result" || part.output.type !== "content") {
        return part;
      }
      const value = "[An image, which you can't see.]";
      return { ...part, output: { type: "text", value } };
    });
    return { ...message, content };
  });
}

export { costOf, limitOf, MODELS, withoutImages, withPlainIds };
