import { homedir } from "node:os";
import { join } from "node:path";
import type { Resources } from "./context.ts";

// What the services use when vtx really runs. Tests make their own.
type CreateResourcesInput = { env: Record<string, string | undefined> };
function createResources(input: CreateResourcesInput): Resources {
  return {
    folder: join(homedir(), ".vtx"),
    bin: join(import.meta.dirname, "..", "..", "bin"),
    parallelKey: input.env.PARALLEL_API_KEY,
    keys: {
      anthropic: input.env.ANTHROPIC_API_KEY,
      openai: input.env.OPENAI_API_KEY,
      google: input.env.GOOGLE_API_KEY,
      xai: input.env.GROK_API_KEY,
      together: input.env.TOGETHER_API_KEY,
    },
  };
}

export { createResources };
