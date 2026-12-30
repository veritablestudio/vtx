import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import type { ModelMessage } from "ai";
import type { Context, Resources } from "../../app/context.ts";
import { limitOf, MODELS } from "../model/model.util.ts";
import type { ThreadEvent } from "./thread.schema.ts";
import { thread } from "./thread.service.ts";

// The real loop, tools and files, against a pretend Together: each test says
// what the model answers, in order, and nothing reaches the network.
type Asked = { name: string; input: string };
type Answer = {
  text?: string;
  calls?: Array<Asked>;
  finish?: string;
  usage?: unknown;
};
type SentMessage = { role: string; content: unknown };

let context: Context;
let resources: Resources;
let answers: Array<Answer | Response>;
let requests: Array<{ messages: Array<SentMessage> }>;
let events: Array<ThreadEvent>;

beforeEach(async (): Promise<void> => {
  const home = await mkdtemp(join(tmpdir(), "vtx-"));
  context = { cwd: home };
  resources = {
    folder: join(home, ".vtx"),
    bin: "/unused",
    parallelKey: undefined,
    keys: {
      anthropic: undefined,
      openai: undefined,
      google: undefined,
      xai: undefined,
      together: "made-up",
    },
  };
  answers = [];
  requests = [];
  events = [];
  vi.stubGlobal(
    "fetch",
    async (_url: unknown, init: { body: string }): Promise<Response> => {
      requests.push(JSON.parse(init.body));
      const answer = answers.shift();
      if (answer === undefined) {
        throw new Error("The model was asked once too often.");
      }
      if (answer instanceof Response) {
        return answer;
      }
      return streamed(answer);
    },
  );
});
afterEach(async (): Promise<void> => {
  vi.unstubAllGlobals();
  await rm(context.cwd, { recursive: true });
});

// An answer as Together streams it.
function streamed(answer: Answer): Response {
  const calls = (answer.calls ?? []).map((asked: Asked, index: number) => {
    return {
      index,
      id: `call-${requests.length}-${index}`,
      type: "function",
      function: { name: asked.name, arguments: asked.input },
    };
  });
  const delta: Record<string, unknown> = { role: "assistant" };
  if (answer.text !== undefined) {
    delta.content = answer.text;
  }
  let finish = answer.finish ?? "stop";
  if (calls.length > 0) {
    delta.tool_calls = calls;
    finish = "tool_calls";
  }
  const chunks = [
    { id: "1", choices: [{ index: 0, delta, finish_reason: null }] },
    { id: "1", choices: [{ index: 0, delta: {}, finish_reason: finish }] },
  ];
  if (answer.usage !== undefined) {
    chunks.push({ id: "1", choices: [], usage: answer.usage } as never);
  }
  const lines = chunks.map((chunk: unknown): string => {
    return `data: ${JSON.stringify(chunk)}\n\n`;
  });
  return new Response(`${lines.join("")}data: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

async function newThread(): Promise<string> {
  const created = await thread.create({ resources, context, input: {} });
  if (!created.ok) {
    throw new Error(created.error.message);
  }
  return created.value.id;
}

type SendInput = { id: string; text: string; signal?: AbortSignal };
async function send(input: SendInput): ReturnType<typeof thread.send> {
  return await thread.send({
    resources,
    context,
    input: {
      signal: new AbortController().signal, // never stopped, unless given
      ...input,
      modelName: "kimi-k3.1-pro",
      onEvent: (event: ThreadEvent): void => {
        events.push(event);
      },
    },
  });
}

function rolesSent(index: number): Array<string> {
  return (requests[index]?.messages ?? []).map((sent: SentMessage): string => {
    return sent.role;
  });
}

describe("sending to a thread", () => {
  it("runs the tools asked for, then answers, and remembers", async () => {
    await writeFile(join(context.cwd, "song.txt"), "Tick, tick... BOOM!");
    const id = await newThread();
    answers = [
      { calls: [{ name: "read", input: '{"path":"song.txt"}' }] },
      { text: "It says boom." },
      { text: "Boom, as I said." },
    ];
    expect(await send({ id, text: "What's in song.txt?" })).toEqual({
      ok: true,
      value: null,
    });
    const aCall = expect.objectContaining({ type: "modelCall" });
    expect(events).toEqual([
      aCall,
      { type: "toolCall", name: "read", input: { path: "song.txt" } },
      {
        type: "toolResult",
        name: "read",
        ok: true,
        output: "1\tTick, tick... BOOM!",
      },
      { type: "text", text: "It says boom." },
      aCall,
    ]);
    expect(JSON.stringify(requests[1])).toContain("Tick, tick... BOOM!");

    await send({ id, text: "Again?" });
    expect(rolesSent(2)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
    ]);
  });

  it("saves what every call used and cost", async () => {
    const id = await newThread();
    const used = {
      prompt_tokens: 1000,
      completion_tokens: 100,
      total_tokens: 1100,
      prompt_tokens_details: { cached_tokens: 400 },
      completion_tokens_details: { reasoning_tokens: 30 },
    };
    answers = [
      { calls: [{ name: "bash", input: '{"command":"true"}' }], usage: used },
      { text: "Done.", usage: used },
    ];
    await send({ id, text: "Go" });
    // kimi: 600 fresh at $2, 400 cached at $0.20, 100 out at $10, per million
    const costUsd = 2 * 0.00228;
    for (const asked of [id, null]) {
      const total = await thread.usage({
        resources,
        context,
        input: { id: asked },
      });
      expect(total).toEqual({
        ok: true,
        value: {
          costUsd: expect.closeTo(costUsd, 10),
          contextTokens: 1100, // the last call's, not the sum
          others: [],
          models: [
            {
              modelName: "kimi-k3.1-pro",
              calls: 2,
              tokens: {
                input: 1200,
                cacheWrite: 0,
                cacheRead: 800,
                output: 200,
              },
              costUsd: expect.closeTo(costUsd, 10),
            },
          ],
        },
      });
    }
    // The model never sees these entries.
    const read = await thread.read({ resources, context, input: { id } });
    expect(read).toMatchObject({ ok: true, value: { length: 4 } });
  });

  it("counts what the commands it ran cost", async () => {
    const id = await newThread();
    // A stand-in for "vtx web": it saves its cost to the thread it's told.
    const entry = JSON.stringify({
      id: "spent",
      seq: 1,
      parentId: null,
      createdAt: new Date().toISOString(),
      type: "spending",
      spending: { name: "web search", costUsd: 0.001 },
    });
    const file = join(resources.folder, "threads");
    const command = `echo "$VTX_MODEL"; printf '\\n%s' '${entry}' >> "${file}/$VTX_THREAD.jsonl"`;
    const asked = { name: "bash", input: JSON.stringify({ command }) };
    answers = [{ calls: [asked, asked] }, { text: "Done." }];
    await send({ id, text: "Go" });
    const spending = { name: "web search", costUsd: 0.001 };
    const spent = events.filter((event: ThreadEvent): boolean => {
      return event.type === "spending";
    });
    expect(spent).toEqual([
      { type: "spending", spending },
      { type: "spending", spending },
    ]);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "toolResult", output: "kimi-k3.1-pro" }),
    );
    const total = await thread.usage({ resources, context, input: { id } });
    expect(total).toMatchObject({
      ok: true,
      value: { others: [{ name: "web search", times: 2, costUsd: 0.002 }] },
    });
  });

  it("tells the model about the web only when there's a key", async () => {
    for (const parallelKey of [undefined, "made-up"]) {
      resources.parallelKey = parallelKey;
      answers = [{ text: "Hi." }];
      await send({ id: await newThread(), text: "Hi" });
      const told = JSON.stringify(requests.at(-1)?.messages[0]);
      expect(told.includes("vtx web search")).toBe(parallelKey !== undefined);
    }
  });

  it("runs several calls in order", async () => {
    const id = await newThread();
    answers = [
      {
        calls: [
          { name: "write", input: '{"path":"a.txt","content":"one"}' },
          {
            name: "edit",
            input: '{"path":"a.txt","oldText":"one","newText":"two"}',
          },
          { name: "bash", input: '{"command":"cat a.txt"}' },
        ],
      },
      { text: "Done." },
    ];
    await send({ id, text: "Go" });
    expect(await readFile(join(context.cwd, "a.txt"), "utf8")).toBe("two");
    expect(events.at(-3)).toMatchObject({ name: "bash", output: "two" });
  });

  it("tells the model about a bad call, once, and goes on", async () => {
    const id = await newThread();
    answers = [
      {
        calls: [
          { name: "read", input: '{"file":"a.txt"}' },
          { name: "read", input: '{"path":' },
          { name: "sing", input: "{}" },
        ],
      },
      { text: "Sorry." },
    ];
    expect(await send({ id, text: "Go" })).toMatchObject({ ok: true });
    expect(rolesSent(1)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "tool",
      "tool",
    ]);
    expect(JSON.stringify(requests[1])).toContain("no tool called sing");
  });

  it("answers calls that were cut off last time", async () => {
    const id = await newThread();
    const call = {
      type: "tool-call",
      toolCallId: "old",
      toolName: "bash",
      input: { command: "make" },
    } as const;
    await thread.append({
      resources,
      context,
      input: { id, message: { role: "assistant", content: [call] } },
    });
    answers = [{ text: "Where were we?" }];
    expect(await send({ id, text: "Hello" })).toMatchObject({ ok: true });
    expect(rolesSent(0)).toEqual(["system", "assistant", "tool", "user"]);
    expect(JSON.stringify(requests[0])).toContain("Interrupted");
  });

  it("answers a failure in the provider's words, and can go on", async () => {
    const id = await newThread();
    answers = [
      new Response('{"error":{"message":"Bad key"}}', { status: 401 }),
      { text: "Hi." },
    ];
    expect(await send({ id, text: "Hello" })).toMatchObject({
      ok: false,
      error: { code: "modelFailed", message: "Bad key" },
    });
    expect(await send({ id, text: "Hello?" })).toMatchObject({ ok: true });
  });

  it("stops a running command, and keeps the thread usable", async () => {
    const id = await newThread();
    answers = [
      {
        calls: [
          { name: "bash", input: '{"command":"sleep 30"}' },
          { name: "write", input: '{"path":"a.txt","content":"no"}' },
        ],
      },
      { text: "OK." },
    ];
    const startedAt = Date.now();
    const signal = AbortSignal.timeout(300);
    expect(await send({ id, text: "Go", signal })).toMatchObject({
      ok: false,
      error: { code: "stopped" },
    });
    expect(Date.now() - startedAt).toBeLessThan(3000);
    await expect(readFile(join(context.cwd, "a.txt"))).rejects.toThrow();
    expect(await send({ id, text: "Never mind" })).toMatchObject({ ok: true });
  });

  it("says so when the reply was cut", async () => {
    const id = await newThread();
    answers = [{ text: "Once upon a", finish: "length" }];
    expect(await send({ id, text: "A story" })).toMatchObject({
      ok: false,
      error: { code: "replyCut" },
    });
  });
});

it("sends an image it read to models that see, a word to the others", async () => {
  resources.keys = {
    anthropic: "a",
    openai: "b",
    google: "c",
    xai: "d",
    together: "e",
  };
  const id = await newThread();
  const call = { toolCallId: "call_1", toolName: "read" };
  const file = { type: "data" as const, data: "SU1BR0U=" };
  const saved: Array<ModelMessage> = [
    { role: "user", content: "Look at shot.png" },
    {
      role: "assistant",
      content: [{ type: "tool-call", ...call, input: { path: "shot.png" } }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          ...call,
          output: {
            type: "content",
            value: [{ type: "file", mediaType: "image/png", data: file }],
          },
        },
      ],
    },
  ];
  for (const message of saved) {
    await thread.append({ resources, context, input: { id, message } });
  }
  const sentTo = async (modelName: string): Promise<string> => {
    requests = [];
    answers = [new Response("{}", { status: 400 })]; // we only want to see it
    const signal = new AbortController().signal;
    const input = {
      id,
      modelName,
      text: "And?",
      signal,
      onEvent: (): void => {},
    };
    await thread.send({ resources, context, input });
    return JSON.stringify(requests[0]);
  };
  expect(await sentTo("claude-sonnet-5-6")).toContain(
    '"source":{"type":"base64","media_type":"image/png","data":"SU1BR0U="}',
  );
  for (const name of ["gpt-6.2-sol", "grok-4.7"]) {
    const sent = await sentTo(name);
    expect(sent).toContain('"type":"input_image"');
    expect(sent).toContain('"image_url":"data:image/png;base64,SU1BR0U="');
  }
  expect(await sentTo("gemini-4-neon")).toContain(
    '"inlineData":{"mimeType":"image/png","data":"SU1BR0U="}',
  );
  const sent = await sentTo("kimi-k3.1-pro");
  expect(sent).toContain("[An image, which you can't see.]");
  expect(sent).not.toContain("SU1BR0U=");
});

describe("compacting", () => {
  // kimi's limit is 1,048,576, so this is over 90% of it.
  const full = {
    prompt_tokens: 950_000,
    completion_tokens: 10,
    total_tokens: 950_010,
  };
  const small = { prompt_tokens: 500, completion_tokens: 9, total_tokens: 509 };
  const bash = (command: string): Array<Asked> => {
    return [{ name: "bash", input: JSON.stringify({ command }) }];
  };
  const LONG = "Tick, tick. ".repeat(10_000); // about 30,000 tokens

  it("sums up the old part in the middle of the work, and goes on", async () => {
    const id = await newThread();
    answers = [
      { text: LONG, usage: small },
      { calls: bash("echo first"), usage: full },
      { text: "They want a song. SUMMARY", usage: full },
      { calls: bash("echo second"), usage: small },
      { text: "Done.", usage: small },
    ];
    await send({ id, text: "Sing to me" });
    expect(await send({ id, text: "Louder" })).toMatchObject({ ok: true });

    // Asked for with the same start as before, so the cache still helps.
    const before = requests[1]?.messages ?? [];
    const asked = requests[2]?.messages ?? [];
    expect(asked.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(JSON.stringify(asked.at(-1))).toContain("summary you write now");

    // Then the summary, and the latest messages as they were.
    const after = requests[3]?.messages ?? [];
    expect(rolesSent(3)).toEqual([
      "system",
      "user",
      "user",
      "assistant",
      "tool",
    ]);
    expect(JSON.stringify(after[1])).toContain("They want a song. SUMMARY");
    expect(JSON.stringify(after[2])).toContain("Louder");
    expect(JSON.stringify(after[4])).toContain("first");
    expect(JSON.stringify(after)).not.toContain("Tick, tick.");
    expect(requests).toHaveLength(5); // once, not again at the next step

    const types = events.map(({ type }): string => {
      return type;
    });
    expect(
      types.filter((type): boolean => {
        return type.startsWith("compact");
      }),
    ).toEqual(["compacting", "compacted"]);
    // Everything is still in the file, and the next message starts from the
    // summary too.
    const saved = await thread.entries({ resources, context, input: { id } });
    expect(JSON.stringify(saved)).toContain("Tick, tick.");
    answers = [{ text: "Hello." }];
    await send({ id, text: "Hi" });
    expect(JSON.stringify(requests[5])).toContain("SUMMARY");
    expect(JSON.stringify(requests[5])).not.toContain("Tick, tick.");
  });

  const now = async (
    id: string,
    signal = new AbortController().signal,
  ): ReturnType<typeof thread.compact> => {
    const input = {
      id,
      modelName: "kimi-k3.1-pro",
      signal,
      onEvent: (event: ThreadEvent): void => {
        events.push(event);
      },
    };
    return await thread.compact({ resources, context, input });
  };

  it("changes nothing when it fails, is stopped, or says nothing", async () => {
    const id = await newThread();
    answers = [{ text: LONG, usage: small }];
    await send({ id, text: "Sing" });
    const messages = await thread.read({ resources, context, input: { id } });
    const stopped = AbortSignal.abort();
    answers = [
      new Response("{}", { status: 400 }),
      { calls: bash("echo no"), usage: small },
      { text: "Half a summ", finish: "length", usage: small },
    ];
    expect(await now(id)).toMatchObject({ ok: false });
    expect(await now(id)).toMatchObject({ error: { code: "noSummary" } });
    expect(await now(id)).toMatchObject({ error: { code: "noSummary" } });
    expect(await now(id, stopped)).toMatchObject({ ok: false });
    expect(await thread.read({ resources, context, input: { id } })).toEqual(
      messages,
    );
  });

  it("keeps your last message word for word, and can go again", async () => {
    const id = await newThread();
    answers = [
      { text: LONG },
      { text: "One." },
      { text: LONG },
      { text: "Two." },
    ];
    await send({ id, text: "Sing about the clock" });
    expect(await now(id)).toMatchObject({ ok: true });
    expect(JSON.stringify(requests[1])).not.toContain("word for word:]");
    const first = await thread.read({ resources, context, input: { id } });
    expect(JSON.stringify(first)).toContain("Sing about the clock");
    await send({ id, text: "And the boom" });
    expect(await now(id)).toMatchObject({ ok: true });
    expect(JSON.stringify(requests[3])).toContain("One."); // the first summary
    const second = await thread.read({ resources, context, input: { id } });
    expect(second).toMatchObject({ value: [{ role: "user" }] });
    expect(JSON.stringify(second)).toContain("Two.");
    expect(JSON.stringify(second)).toContain("And the boom");
    expect(await now(id)).toMatchObject({ error: { code: "alreadyShort" } });
  });

  it("drops Claude's old thinking, signed for messages that changed", async () => {
    const id = await newThread();
    const say = async (message: ModelMessage): Promise<void> => {
      await thread.append({ resources, context, input: { id, message } });
    };
    const thought = (text: string, provider: string): ModelMessage => {
      const providerOptions = { [provider]: { signature: "signed" } };
      return {
        role: "assistant",
        content: [
          { type: "reasoning", text: `${provider} thought`, providerOptions },
          { type: "text", text },
        ],
      };
    };
    await say({ role: "user", content: LONG });
    await say({ role: "assistant", content: LONG });
    await say({ role: "user", content: "Next" });
    await say(thought("Kept.", "anthropic"));
    await say(thought("Kept too.", "google"));
    answers = [{ text: "Summed up." }];
    expect(await now(id)).toMatchObject({ ok: true });
    await say(thought("New.", "anthropic"));
    const left = await thread.read({ resources, context, input: { id } });
    expect(left).toMatchObject({
      value: [
        { role: "user" },
        { content: "Next" },
        { content: [{ text: "Kept." }] },
        { content: [{ text: "google thought" }, { text: "Kept too." }] },
        { content: [{ text: "anthropic thought" }, { text: "New." }] },
      ],
    });
  });
});

it("stops a thread where the price goes up, or where the model is full", () => {
  const limits = Object.fromEntries(
    MODELS.map((model): [string, number] => {
      return [model.name, limitOf({ model })];
    }),
  );
  expect(limits).toMatchObject({
    "gpt-6.1-terra": 272_000,
    "claude-haiku-5-5": 100_000,
    "grok-4.7": 200_000,
    "claude-sonnet-5-6": 1_000_000,
  });
});
