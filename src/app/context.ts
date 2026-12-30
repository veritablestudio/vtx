import type { Keys } from "../domain/model/model.schema.ts";

// Where a call comes from: the project folder it's about.
type Context = { cwd: string };

// What a service can use.
type Resources = {
  folder: string; // where vtx keeps its files: ~/.vtx
  bin: string; // where the vtx command is, for the agent's bash
  parallelKey: string | undefined; // for the web
  keys: Keys; // each provider's API key, when there is one
};

// What every service function gets: what it can use, where the call comes
// from, and its own input.
type ServiceInput<Input> = {
  resources: Resources;
  context: Context;
  input: Input;
};

export type { Context, Resources, ServiceInput };
