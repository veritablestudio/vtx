import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
  setCapabilityOverrides,
  type SelectItem,
  type Terminal,
} from "@earendil-works/pi-tui";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Context, Resources } from "../../../app/context.ts";
import { MODELS } from "../../model/model.util.ts";
import { thread } from "../thread.service.ts";
import { Picker } from "../component/picker.tui.ts";
import { Row } from "../component/row.tui.ts";
import { SplitLine } from "../component/split-line.tui.ts";
import { stripFor, YourMessage } from "../component/your-message.tui.ts";
import { chat } from "./index.tui.ts";
import { MODEL_HEADING, modelWords } from "./index.util.ts";
import { titleWords, callSteps } from "./index.util.ts";
import { contextLeft, dollars } from "./index.util.ts";

let context: Context;
let resources: Resources;
let replies: Array<unknown>;
let raw: string; // everything written to the pretend terminal
let press: (keys: string) => void;

beforeEach(async (): Promise<void> => {
  const cwd = await mkdtemp(join(tmpdir(), "vtx-"));
  context = { cwd };
  resources = {
    folder: join(cwd, ".vtx"),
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
  raw = "";
  replies = [];
  const answer = async (): Promise<Response> => {
    const chunk = {
      id: "1",
      choices: [{ index: 0, delta: replies.shift(), finish_reason: "stop" }],
      usage: {
        prompt_tokens: 400_000,
        completion_tokens: 1000,
        total_tokens: 401_000,
      },
    };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  };
  vi.stubGlobal("fetch", vi.fn(answer));
});
afterEach(async (): Promise<void> => {
  vi.unstubAllGlobals();
  await rm(context.cwd, { recursive: true });
});

let opened: Array<string> = [];

function nothing(): void {}

function pretendTerminal(): Terminal {
  return {
    columns: 200,
    rows: 40,
    kittyProtocolActive: false,
    start: (onInput): void => {
      press = onInput;
    },
    write: (data): void => {
      raw += data;
    },
    drainInput: async (): Promise<void> => {},
    stop: nothing,
    moveBy: nothing,
    hideCursor: nothing,
    showCursor: nothing,
    clearLine: nothing,
    clearFromCursor: nothing,
    clearScreen: nothing,
    setTitle: nothing,
    setProgress: nothing,
    setProgramStatus: nothing,
  };
}

function open(
  id: string | null,
  modelName: string | null = "kimi-k3.1-pro",
): Promise<void> {
  return chat({
    resources,
    context,
    id,
    modelName,
    signal: new AbortController().signal,
    terminal: pretendTerminal(),
    openLink: (url: string): void => {
      opened.push(url);
    },
  });
}

async function shows(text: string): Promise<void> {
  await vi.waitFor((): void => {
    expect(stripVTControlCharacters(raw)).toContain(text);
  });
}

it("chats, switches model, and shows what it cost", async () => {
  const call = { name: "bash", arguments: '{"command":"echo hi"}' };
  replies = [
    { tool_calls: [{ index: 0, id: "1", function: call }] },
    { content: "It said\u001b]52;c;x\u0007 **hi**." }, // tries the clipboard
  ];
  const done = open(null);
  await shows("kimi-k3.1-pro · $0.0000 total · 100% left");
  press("Run echo");
  press("\r");
  await shows(" bash     echo hi");
  await shows("It said]52;c;x hi.");
  expect(raw).not.toContain("\u001b]52");
  // 400,000 in at $2 and 1,000 out at $10 per million, twice
  await shows(" cost     $1.6200");
  await shows("kimi-k3.1-pro · $1.6200 total · 61% left");

  press("/usage");
  press("\r");
  await shows("All threads       $1.6200");
  await shows("  kimi-k3.1-pro   $1.6200       2   800,000        0   2,000");

  press("\u0003"); // back to the chat
  await shows("61% left");
  press("/model");
  press("\r");
  const heading = "in       out      context   images   released";
  const qwen = "$0.17     $0.25   262k      no       Feb 23, 2026";
  await shows(heading);
  await shows(qwen);
  raw = "";
  press("qwn"); // the letters in order are enough
  await shows("→ qwen3.5-9b");
  press("\r");
  await shows("qwen3.5-9b · $1.6200 total · 0% left");

  raw = "";
  press("\u0003");
  await done;
  // It stays in the terminal, without the input box and status line.
  expect(stripVTControlCharacters(raw)).toContain("It said]52;c;x hi.");
  expect(stripVTControlCharacters(raw)).not.toContain("% left");
});

it("shows a thread again when you come back to it", async () => {
  replies = [{ content: "Hello, superbia." }];
  const first = open(null);
  await shows("% left");
  press("Hi there");
  press("\r");
  await shows("Hello, superbia.");
  press("\u0004");
  await first;

  raw = "";
  const latest = await thread.latest({ resources, context, input: {} });
  if (!latest.ok) {
    throw new Error(latest.error.message);
  }
  const second = open(latest.value.id);
  await shows(" Hi there ");
  // With the model that gave it on the line below.
  await vi.waitFor((): void => {
    expect(stripVTControlCharacters(raw)).toMatch(
      /Hello, superbia\.\s+model    kimi-k3\.1-pro\s+cost     \$0\.8100/,
    );
  });
  press("/quit");
  press("\r");
  await second;
});

it("copies what you select only when you ask", async () => {
  let isOpen = true;
  const done = open(null).finally((): void => {
    isOpen = false;
  });
  await shows("% left");
  press("/usage");
  press("\r");
  await shows("All threads   $0.0000");
  for (const copy of ["\u001b[99;9u", "\u0003"]) {
    raw = "";
    press("\u001b[<0;2;5M"); // the mouse goes down on the fifth row,
    press("\u001b[<32;12;5M"); // moves along it,
    press("\u001b[<0;12;5m"); // and lets go
    await new Promise((resolve): void => {
      setTimeout(resolve, 50);
    });
    expect(raw).not.toContain("\u001b]52");
    press(copy);
    await vi.waitFor((): void => {
      const [, copied] = /\]52;c;([\w+/=]+)/.exec(raw) ?? [];
      const text = Buffer.from(copied ?? "", "base64").toString();
      expect(text).toBe("All threads");
    });
  }

  // Ctrl+C clears the text, and letting go of it doesn't leave.
  press("\u0003"); // back to the chat
  press("half a thought");
  await shows("half a thought");
  raw = "";
  press("\u001b[99;5u");
  await vi.waitFor((): void => {
    expect(raw).not.toBe(""); // the screen is drawn again, without it
  });
  expect(raw).not.toContain("half a thought");
  press("\u001b[99;5:3u");
  await new Promise((resolve): void => {
    setTimeout(resolve, 50);
  });
  expect(isOpen).toBe(true);
  press("\u001b[99;5u");
  await done;
});

it("deletes a word with Option+Delete, with or without Shift", async () => {
  replies = [{ content: "Got it." }];
  const done = open(null);
  await shows("% left");
  press("one two three");
  press("\u001b[127;4u"); // Option+Shift+Delete
  press("\u001b[127;3u"); // Option+Delete
  press("\r");
  await shows("Got it.");
  press("\u0004");
  await done;
  expect(stripVTControlCharacters(raw)).toMatch(/ one {10}/);
});

it("goes back to another thread in this folder", async () => {
  replies = [{ content: "Hello, superbia." }, { content: "Bye, superbia." }];
  const elsewhere = { cwd: "/elsewhere" };
  const other = await thread.create({
    resources,
    context: elsewhere,
    input: {},
  });
  if (!other.ok) {
    throw new Error(other.error.message);
  }
  await thread.append({
    resources,
    context: elsewhere,
    input: {
      id: other.value.id,
      message: { role: "user", content: "Not from here" },
    },
  });

  const done = open(null);
  await shows("% left");
  press("First thread");
  press("\r");
  await shows("Hello, superbia.");
  press("/new");
  press("\r");
  await shows(" · 100% left");
  press("Second thread");
  press("\r");
  await shows("Bye, superbia.");

  raw = "";
  press("/threads");
  press("\r");
  await shows("→ Second thread");
  await shows("First thread");
  expect(raw).not.toContain("Not from here");
  raw = "";
  press("\u001b[B"); // down, to the older one
  press("\r");
  await shows("Hello, superbia.");
  expect(raw).not.toContain("Bye, superbia.");
  press("\u0004");
  await done;
});

it("never says there's more context left than there is", () => {
  expect(contextLeft({ usedTokens: 1, contextTokens: 1000 })).toBe(99);
  expect(contextLeft({ usedTokens: 2000, contextTokens: 1000 })).toBe(0);
});

it("never shows a cost as nothing when there is one", () => {
  expect(dollars(0)).toBe("$0.0000");
  expect(dollars(0.00002)).toBe("<$0.0001");
  expect(dollars(0.0123)).toBe("$0.0123");
});

it("opens the commands on /, and steps back with Esc", async () => {
  const done = open(null);
  await shows("% left");
  press("/");
  await shows("→ model");
  for (const name of ["usage", "threads", "new", "quit"]) {
    await shows(`  ${name} `);
  }
  press("u");
  await shows("→ usage");
  press("\r");
  await shows("All threads   $0.0000");
  raw = "";
  press("\u001b"); // to the commands, on the one it came from
  await shows("→ usage");
  raw = "";
  press("t");
  press("m");
  press("\u001b"); // to the chat, with what was typed
  await shows(" /tm ");
  await shows("% left");
  raw = "";
  press("p is full");
  await shows(" /tmp is full");
  press("\u0003"); // clears it

  raw = "";
  press("/");
  await shows("→ model");
  raw = "";
  press("\u007f"); // Delete takes the / away
  await shows("% left");
  expect(stripVTControlCharacters(raw)).not.toContain(" / ");
  for (const key of "/quit\r") {
    press(key);
  }
  await done;
});

it("puts a soft strip behind your message, in the terminal's colors", () => {
  const strip = stripFor({
    background: { r: 0, g: 0, b: 0 },
    foreground: { r: 100, g: 100, b: 200 },
  });
  const message = new YourMessage("Hi", (): typeof strip => {
    return strip;
  });
  const [line] = message.render(10);
  expect(line).toContain("\u001b[48;2;12;12;24m");
  expect(stripVTControlCharacters(line ?? "")).toBe(" Hi       ");
  expect(stripFor({})).toBeNull();
});

it("leaves a pasted prompt mark out of a thread's name", () => {
  expect(titleWords("› > fix the song\nplease")).toBe("fix the song");
  expect(titleWords("a > b")).toBe("a > b");
});

it("opens a web link you click, and no other kind", async () => {
  opened = [];
  replies = [
    { content: "[song](https://superbia.test/a) [file](file:///etc/hosts)" },
  ];
  setCapabilityOverrides({ hyperlinks: true });
  const done = open(null);
  await shows("% left");
  expect(raw).toContain("\u001b]22;text"); // the text pointer
  press("Hi");
  press("\r");
  await shows("song file");
  // The hand shows over the web link only.
  const shapes: Array<string> = [];
  for (const column of [3, 4, 8, 30]) {
    raw = "";
    for (let row = 1; row <= 6; row += 1) {
      press(`\u001b[<35;${column};${row}M`);
    }
    shapes.push(raw.match(/(?<=\]22;)\w+/g)?.join(" ") ?? "");
  }
  expect(shapes).toEqual(["pointer text", "pointer text", "", ""]);
  // Its row on the screen: the top gap, your message, a gap, the reply.
  for (let row = 1; row <= 6; row += 1) {
    for (const column of [3, 8]) {
      press(`\u001b[<0;${column};${row}M`);
      press(`\u001b[<0;${column};${row}m`);
    }
  }
  expect(opened).toEqual(["https://superbia.test/a"]);
  press("\u0004");
  await done;
});

it("lays a chained command out, a step per line", () => {
  const steps = (command: string): Array<string> => {
    return callSteps({ command });
  };
  expect(steps("pnpm test")).toEqual(["pnpm test"]);
  expect(steps("pnpm test && git add . || echo no; ls | head -3")).toEqual([
    "pnpm test &&",
    "git add . ||",
    "echo no",
    "ls | head -3",
  ]);
  expect(steps("a &&\n  b\n\nc # don't; stop\nd")).toEqual([
    "a &&",
    "b",
    "c # don't; stop",
    "d",
  ]);
  // Quotes, brackets and escapes hold their own.
  for (const command of [
    `echo "one; two" 'a && b' c\\;d`,
    "(cd a; ls) | wc -l",
    "echo $(a; b) ${c}",
    "sleep 1 & wait",
  ]) {
    expect(steps(command)).toEqual([command]);
  }
  // Not sure, so as typed.
  for (const command of [
    "for a in 1 2; do echo $a; done",
    "cat <<END; ls\nit's; a\nEND",
    `echo "$(echo "a; b")"; ls`,
    "echo it's; ls",
  ]) {
    expect(steps(command)).toEqual(command.split("\n"));
  }
  const long = steps("ls\n".repeat(50));
  expect(long).toHaveLength(11);
  expect(long.at(-1)).toBe("… 40 more lines");
});

it("wraps a long step further in than the next one", () => {
  const view = new Row({ name: "bash", lines: ["one two three", "four"] });
  expect(view.render(20).map(stripVTControlCharacters)).toEqual([
    " bash     one two",
    "            three",
    "          four",
  ]);
});

it("shows a failure under its own call, also when you come back", async () => {
  const edit = {
    name: "edit",
    arguments: '{"path":"song.txt","oldText":"a","newText":"b"}',
  };
  const bash = { name: "bash", arguments: '{"command":"true"}' };
  replies = [
    {
      tool_calls: [
        { index: 0, id: "1", function: edit },
        { index: 1, id: "2", function: bash },
      ],
    },
    { content: "Sorry." },
  ];
  const inOrder =
    /edit     song\.txt\s+There is no file at song\.txt\.\s+bash     true/;
  const first = open(null);
  await shows("% left");
  press("Go");
  press("\r");
  await shows("Sorry.");
  expect(stripVTControlCharacters(raw)).toMatch(
    /edit     song\.txt[^]*There is no file at song\.txt\.[^]*bash     true/,
  );
  press("\u0004");
  await first;

  raw = "";
  const latest = await thread.latest({ resources, context, input: {} });
  if (!latest.ok) {
    throw new Error(latest.error.message);
  }
  const second = open(latest.value.id);
  await shows("Sorry.");
  expect(stripVTControlCharacters(raw)).toMatch(inOrder);
  press("\u0004");
  await second;
});

it("goes back to the model a thread was using", async () => {
  // One thread with qwen, then a newer one with kimi.
  for (const name of ["qwen3.5-9b", "kimi-k3.1-pro"]) {
    replies = [{ content: `From ${name}.` }];
    raw = "";
    const done = open(null, name);
    await shows("% left");
    press(`Hi ${name}`);
    press("\r");
    await shows(`From ${name}.`);
    press("\u0004");
    await done;
  }

  raw = "";
  const done = open(null, null); // a fresh start: the last one used
  await shows("kimi-k3.1-pro · $0.0000 total · 100% left");
  press("/threads");
  press("\r");
  await shows("Hi qwen3.5-9b");
  press("qwen");
  raw = "";
  press("\r");
  await shows("From qwen3.5-9b.");
  await vi.waitFor((): void => {
    expect(stripVTControlCharacters(raw)).toMatch(
      /qwen3\.5-9b · \$[\d.]+ total · \d+% left/,
    );
  });
  press("\u0004");
  await done;

  raw = "";
  const picked = open(null, "qwen3.5-9b"); // --model wins
  await shows("qwen3.5-9b · $0.0000 total · 100% left");
  press("\u0004");
  await picked;
});

it("keeps the right end of a split line in a narrow window", () => {
  const line = new SplitLine();
  line.set({ left: " vtx", right: "model · 97% left", keep: "right" });
  expect(line.render(26)).toEqual([" vtx     model · 97% left"]);
  expect(line.render(20)).toEqual(["   model · 97% left"]);
  const [cut = ""] = line.render(10);
  expect(stripVTControlCharacters(cut)).toBe(" model ·…");
  line.set({ left: " vtx is working", right: "model", keep: "left" });
  expect(line.render(18)).toEqual([" vtx is working"]);
});

it("jumps down when you send, not while you type or it answers", async () => {
  const long = Array.from({ length: 80 }, (_, index): string => {
    return `- line ${index}.`;
  }).join("\n");
  replies = [{ content: long }, { content: `${long}\n\nThe end.` }];
  const done = open(null);
  await shows("% left");
  press("Go");
  press("\r");
  await shows("line 79.");
  await shows("$0.8100 total");

  const scrollUp = "\u001b[<64;10;5M";
  for (let turn = 0; turn < 60; turn += 1) {
    press(scrollUp);
  }
  await shows("line 0.");
  raw = "";
  press("more");
  await shows("more");
  expect(stripVTControlCharacters(raw)).not.toContain("line 79.");
  press("\r");
  await shows("The end.");

  // Scrolled up while it answers, you stay where you are.
  replies = [{ content: "Third answer." }];
  press("again");
  press("\r");
  for (let turn = 0; turn < 60; turn += 1) {
    press(scrollUp);
  }
  raw = "";
  await shows("$2.4300 total");
  expect(stripVTControlCharacters(raw)).not.toContain("Third answer.");
  press("\u0004");
  await done;
});

it("offers a model that sees, before sending an image to one that can't", async () => {
  resources.keys.xai = "made-up";
  const shot = join(context.cwd, "my shot.png");
  await writeFile(shot, "");
  const done = open(null);
  await shows("% left");
  press("/logo.png is missing"); // no such file: only words
  await shows("is missing");
  expect(raw).not.toContain("can't see images");
  press("\u0003");

  const dropped = shot.replaceAll(" ", String.raw`\ `);
  press(`\u001b[200~${dropped}\u001b[201~`);
  await shows("kimi-k3.1-pro can't see images · Enter to switch");
  press(" what is this");
  raw = "";
  press("\r");
  await shows("Pick a model");
  await shows("grok-4.7");
  expect(stripVTControlCharacters(raw)).not.toContain("qwen3.5-9b");
  expect(fetch).not.toHaveBeenCalled();
  raw = "";
  press("\r");
  await shows("grok-4.7 · $0.0000 total");
  await shows("what is this"); // still in the box
  expect(raw).not.toContain("can't see images");
  press("\u0003");
  press("\u0004");
  await done;
});

it("starts every column of the models right under its title", () => {
  const same = (text: string): string => {
    return text;
  };
  const picker = new Picker({
    items: MODELS.map((model): SelectItem => {
      return {
        value: model.name,
        label: model.name,
        description: modelWords(model),
      };
    }),
    heading: MODEL_HEADING,
    current: null,
    prompt: "",
    placeholder: "",
    rows: 50,
    theme: {
      selectedPrefix: same,
      selectedText: same,
      description: same,
      scrollInfo: same,
      noMatch: same,
    },
    onPick: nothing,
    onErase: nothing,
  });
  const [heading = "", ...rows] = picker.render(120).slice(2);
  expect(rows).toHaveLength(MODELS.length);
  for (const title of ["in", "out", "context", "images", "released"]) {
    const start = heading.indexOf(` ${title}`) + 1;
    for (const row of rows) {
      expect(row[start - 1]).toBe(" ");
      if (title !== "out") {
        expect(row[start]).not.toBe(" "); // a small price there is indented
      }
    }
  }
});

it("compacts when you ask, as a row like a tool's, also when you come back", async () => {
  const long = "Tick, tick. ".repeat(20_000);
  replies = [{ content: long }, { content: "They sang." }, { content: "Hi." }];
  const done = open(null);
  await shows("% left");
  press("/compact");
  press("\r");
  await shows("There is nothing to compact yet.");
  press("Sing");
  press("\r");
  await shows("$0.8100 total · 61% left");
  press("/compact");
  press("\r");
  await shows(" compact  401k → 1k tokens");
  await shows("          cost $0.8100");
  await shows("$1.6200 total · 99% left");
  expect(stripVTControlCharacters(raw)).not.toContain("They sang.");
  press("\u0004");
  await done;

  raw = "";
  const last = await thread.latest({ resources, context, input: {} });
  if (!last.ok) {
    throw new Error("No thread.");
  }
  const again = open(last.value.id);
  await shows(" compact  401k → 1k tokens");
  press("\u0004");
  await again;
});
