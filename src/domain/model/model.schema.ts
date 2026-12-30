import { z } from "zod";

// Who we send the request to. Together hosts the open models, in the US.
const Provider = z.enum(["anthropic", "openai", "google", "xai", "together"]);
type Provider = z.infer<typeof Provider>;

// Each provider's API key: undefined or empty when there isn't one.
type Keys = Record<Provider, string | undefined>;

// Dollars per million tokens.
const Prices = z.object({
  input: z.number(), // read fresh
  cacheWrite: z.number(), // read fresh, and kept for next time
  cacheRead: z.number(), // read back from the cache
  output: z.number(), // thinking included
});
type Prices = z.infer<typeof Prices>;

// The tokens one call used, each counted once.
const Tokens = z.object({
  input: z.number(),
  cacheWrite: z.number(),
  cacheRead: z.number(),
  output: z.number(),
});
type Tokens = z.infer<typeof Tokens>;

// A model you can pick.
const Model = z.object({
  name: z.string(), // what you call it: "kimi-k3.1-pro"
  family: z.string(), // the lab's name for its models: "kimi"
  provider: Provider,
  modelId: z.string(), // the provider's name for it
  released: z.iso.date(), // the day this version came out
  contextTokens: z.number(), // the most it can take in at once
  // Can look at an image a tool read. The provider has to take one there too:
  // the AI SDK sends Together the file as text, so none of its models can yet.
  seesImages: z.boolean(),
  prices: Prices,
  // Some charge more for a whole call once its prompt passes a length.
  longPrompt: z.object({ overTokens: z.number(), prices: Prices }).nullable(),
});
type Model = z.infer<typeof Model>;

export { Model, Prices, Provider, Tokens, type Keys };
