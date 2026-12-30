import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createTogetherAI } from "@ai-sdk/togetherai";
import { createXai } from "@ai-sdk/xai";
import { failure, success, type Result } from "@veritable/vhs";
import type { LanguageModel } from "ai";
import type { ServiceInput } from "../../app/context.ts";
import type { Model, Provider } from "./model.schema.ts";
import { MODELS } from "./model.util.ts";

// How to reach a model at each provider.
type ConnectInput = { apiKey: string; modelId: string };
const CONNECT: Record<Provider, (input: ConnectInput) => LanguageModel> = {
  anthropic: ({ apiKey, modelId }): LanguageModel => {
    return createAnthropic({ apiKey })(modelId);
  },
  openai: ({ apiKey, modelId }): LanguageModel => {
    return createOpenAI({ apiKey })(modelId);
  },
  google: ({ apiKey, modelId }): LanguageModel => {
    return createGoogleGenerativeAI({ apiKey })(modelId);
  },
  xai: ({ apiKey, modelId }): LanguageModel => {
    return createXai({ apiKey })(modelId);
  },
  together: ({ apiKey, modelId }): LanguageModel => {
    return createTogetherAI({ apiKey })(modelId);
  },
};

// The models you can use right now: the ones whose provider has a key.
type ModelListInput = Record<string, never>;
async function list({
  resources,
}: ServiceInput<ModelListInput>): Promise<Result<Array<Model>>> {
  const models = MODELS.filter((found: Model): boolean => {
    return Boolean(resources.keys[found.provider]);
  });
  return success({ value: models });
}

// One model by its name, ready to call.
type ModelConnectInput = { name: string };
async function connect({
  resources,
  input,
}: ServiceInput<ModelConnectInput>): Promise<Result<LanguageModel>> {
  const found = MODELS.find((candidate: Model): boolean => {
    return candidate.name === input.name;
  });
  if (found === undefined) {
    return failure({ category: "notFound", code: "modelNotFound" });
  }
  const apiKey = resources.keys[found.provider];
  if (!apiKey) {
    return failure({
      category: "unauthorized",
      code: "keyMissing",
      message: `${found.name} needs an API key for ${found.provider}.`,
    });
  }
  return success({
    value: CONNECT[found.provider]({ apiKey, modelId: found.modelId }),
  });
}

// The models a thread can talk to.
const model = { list, connect };

export { model };
