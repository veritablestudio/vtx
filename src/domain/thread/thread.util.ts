import type { ModelMessage } from "ai";
import type { ThreadEntry } from "./thread.schema.ts";

const CHARS_PER_TOKEN = 4; // roughly, in English and code
const IMAGE_TOKENS = 1600; // about the most one costs, at the size we send
const LAST_ASK_CHARS = 20_000;

// A message the model still gets. A summary isn't one saved message: no seq.
type Held = { seq: number | null; message: ModelMessage };

// What the model gets of a thread: all of it, or after a compaction its
// summary and the messages kept from before it, then everything since.
type EntriesInput = { entries: Array<ThreadEntry> };
function heldIn({ entries }: EntriesInput): Array<Held> {
  const held: Array<Held> = [];
  let keepFrom = 0;
  let compactedAt = 0;
  for (const entry of entries) {
    if (entry.type === "compaction") {
      const { summary } = entry.compaction;
      keepFrom = entry.compaction.keepFrom;
      compactedAt = entry.seq;
      held[0] = { seq: null, message: { role: "user", content: summary } };
    }
  }
  for (const { seq, ...entry } of entries) {
    if (entry.type !== "message" || seq < keepFrom) {
      continue;
    }
    let { message } = entry;
    if (seq < compactedAt) {
      message = withoutClaudeThinking({ message });
    }
    held.push({ seq, message });
  }
  return held;
}

// Claude signs its thinking for the exact messages before it, and refuses a
// thread where those changed. Other providers want theirs left alone.
type MessageInput = { message: ModelMessage };
function withoutClaudeThinking({ message }: MessageInput): ModelMessage {
  if (message.role !== "assistant" || typeof message.content === "string") {
    return message;
  }
  const content = message.content.filter((part): boolean => {
    return part.type !== "reasoning" || !part.providerOptions?.anthropic;
  });
  return { ...message, content };
}

// How many tokens the thread is now: what the last call counted, and a guess
// for what came after it.
function sizeOf({ entries }: EntriesInput): number {
  let size = 0;
  for (const entry of entries) {
    if (entry.type === "modelCall") {
      const { input, cacheWrite, cacheRead, output } = entry.call.tokens;
      size = input + cacheWrite + cacheRead + output;
    }
    if (entry.type === "compaction") {
      size = entry.compaction.afterTokens;
    }
    if (entry.type === "message") {
      size += tokensIn({ messages: [entry.message] });
    }
  }
  return size;
}

type TokensInInput = { messages: Array<ModelMessage> };
function tokensIn({ messages }: TokensInInput): number {
  let tokens = 0;
  for (const { content } of messages) {
    if (typeof content === "string") {
      tokens += content.length / CHARS_PER_TOKEN;
      continue;
    }
    for (const part of content) {
      if (part.type === "tool-result" && part.output.type === "content") {
        tokens += IMAGE_TOKENS; // not its bytes
      } else {
        tokens += JSON.stringify(part).length / CHARS_PER_TOKEN;
      }
    }
  }
  return Math.ceil(tokens);
}

// Where to cut: the latest messages that fit stay, the rest is summarized. A
// tool's answer never stays without its call, and what you just said always
// stays.
type SplitInput = { held: Array<Held>; keepTokens: number };
type Split = { old: Array<Held>; kept: Array<Held> };
function splitOf({ held, keepTokens }: SplitInput): Split {
  let cut = held.length;
  let tokens = 0;
  for (let index = held.length - 1; index >= 0; index -= 1) {
    const message = held[index]?.message;
    if (message === undefined) {
      break;
    }
    tokens += tokensIn({ messages: [message] });
    const isJustSaid = index === held.length - 1 && message.role === "user";
    if (tokens > keepTokens && !isJustSaid) {
      break;
    }
    if (message.role !== "tool") {
      cut = index;
    }
  }
  return { old: held.slice(0, cut), kept: held.slice(cut) };
}

const SUMMARY_PROMPT = `This thread is getting long, so everything above will be replaced by a summary you write now. Don't go on with the work, and don't call any tools: only write the summary. You will carry on from it alone, so keep everything you'd need:

- What the person asked for, and how they want things done.
- What was decided, and why.
- Files read, made or changed, with their full paths, and what matters in each.
- Commands that matter and what they showed, errors with their exact words.
- What is done, what isn't, and the next step.

Leave out anything that no longer matters. Never include passwords or keys.`;

// The summary as the model gets it, with your last message word for word when
// that isn't among the ones kept.
type SummaryInput = { text: string; split: Split };
function summaryWords({ text, split }: SummaryInput): string {
  const words = `[This thread was made shorter. A summary of everything before this point:]\n\n${text}`;
  const isYours = ({ seq, message }: Held): boolean => {
    return seq !== null && message.role === "user";
  };
  const asked = split.old.findLast(isYours)?.message.content;
  if (split.kept.some(isYours) || typeof asked !== "string") {
    return words;
  }
  return `${words}\n\n[The person's last message, word for word:]\n\n${asked.slice(0, LAST_ASK_CHARS)}`;
}

export {
  heldIn,
  sizeOf,
  splitOf,
  SUMMARY_PROMPT,
  summaryWords,
  tokensIn,
  type Held,
};
