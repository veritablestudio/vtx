import { modelMessageSchema } from "ai";
import { z } from "zod";
import { Tokens } from "../model/model.schema.ts";

// What every entry has, whatever its type.
const base = {
  seq: z.number(), // its place in the thread, from 1
  id: z.string(),
  parentId: z.string().nullable(),
  createdAt: z.string(),
};

// One call to a model: what it used, cost and took. The cost is kept, not
// worked out later, since prices change.
const ModelCall = z.object({
  modelName: z.string(),
  tokens: Tokens,
  thinkingTokens: z.number(), // part of tokens.output
  costUsd: z.number(),
  finishReason: z.string(),
  durationMs: z.number(),
  firstOutputMs: z.number().nullable(), // how long until it began to answer
});
type ModelCall = z.infer<typeof ModelCall>;

// Something else that cost money: a web search the agent ran.
const Spending = z.object({ name: z.string(), costUsd: z.number() });
type Spending = z.infer<typeof Spending>;

// The thread made shorter for the model: a summary in place of its older
// messages. They stay in the file, and on your screen.
const Compaction = z.object({
  summary: z.string(),
  keepFrom: z.number(), // the seq of the first message kept as it was
  beforeTokens: z.number(),
  afterTokens: z.number(), // a guess, until the next call counts them
  call: ModelCall, // the one that wrote the summary
});
type Compaction = z.infer<typeof Compaction>;

// One line in a thread's file. To save something new, add a type here.
const ThreadEntry = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("thread"), // always the first line
    version: z.literal(1),
    cwd: z.string(),
  }),
  z.object({
    ...base,
    type: z.literal("message"),
    message: modelMessageSchema,
  }),
  z.object({ ...base, type: z.literal("modelCall"), call: ModelCall }),
  z.object({ ...base, type: z.literal("spending"), spending: Spending }),
  z.object({
    ...base,
    type: z.literal("compaction"),
    compaction: Compaction,
  }),
]);
type ThreadEntry = z.infer<typeof ThreadEntry>;

// A thread in a list of them.
type ThreadSummary = {
  id: string;
  title: string; // the first thing you said, all of it
  updatedAt: string;
};

// What was used, by model, the most expensive first.
type ModelUsage = {
  modelName: string;
  calls: number;
  tokens: Tokens;
  costUsd: number;
};
type SpendingUsage = { name: string; times: number; costUsd: number };
type Usage = {
  models: Array<ModelUsage>;
  others: Array<SpendingUsage>;
  costUsd: number;
  contextTokens: number; // how long the thread was at its last call
};

// What a client hears while the agent works. Never saved: the entries are.
type ThreadEvent =
  | { type: "text"; text: string } // the next piece of the reply
  | { type: "toolCall"; name: string; input: unknown }
  | { type: "toolResult"; name: string; ok: boolean; output: string }
  | { type: "spending"; spending: Spending } // by the tool that just ran
  | { type: "compacting" } // it has begun
  | { type: "compacted"; compaction: Compaction }
  | { type: "modelCall"; call: ModelCall }; // a reply is done, and saved

export {
  Compaction,
  ModelCall,
  Spending,
  ThreadEntry,
  type ModelUsage,
  type SpendingUsage,
  type ThreadEvent,
  type ThreadSummary,
  type Usage,
};
