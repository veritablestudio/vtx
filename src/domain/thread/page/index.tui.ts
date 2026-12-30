import { styleText } from "node:util";
import {
  CombinedAutocompleteProvider,
  Container,
  Markdown,
  getOsc8LinkAtColumn,
  isKeyRelease,
  matchesKey,
  ScrollView,
  setKeybindings,
  Spacer,
  Text,
  TuiAltScreen,
  VStack,
  type Component,
  type MarkdownTheme,
  type RgbColor,
  type SelectItem,
  type SelectListTheme,
  type Terminal,
  type TerminalColors,
  type TuiInputListenerResult,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type { Result } from "@veritable/vhs";
import type { ModelMessage } from "ai";
import type { Context, Resources } from "../../../app/context.ts";
import { KEYS, MessageBox } from "../component/message-box.tui.ts";
import { Picker } from "../component/picker.tui.ts";
import { Row } from "../component/row.tui.ts";
import { SplitLine } from "../component/split-line.tui.ts";
import { stripFor, YourMessage } from "../component/your-message.tui.ts";
import type { Model } from "../../model/model.schema.ts";
import { model } from "../../model/model.service.ts";
import { limitOf } from "../../model/model.util.ts";
import type {
  Compaction,
  ModelCall,
  ThreadEvent,
  ThreadSummary,
  Usage,
} from "../thread.schema.ts";
import { thread } from "../thread.service.ts";
import {
  callSteps,
  contextLeft,
  dollars,
  firstLine,
  hasImage,
  isWebLink,
  safe,
  shortPath,
  MODEL_HEADING,
  modelWords,
  thousands,
  titleWords,
  usageWords,
  when,
} from "./index.util.ts";

// The ones marked always also work while the agent does.
const COMMANDS = [
  { name: "model", description: "Pick another model", always: true },
  { name: "usage", description: "Tokens and dollars used", always: true },
  {
    name: "threads",
    description: "Go back to a thread in this folder",
    always: false,
  },
  {
    name: "compact",
    description: "Sum up the older part, so each reply costs less",
    always: false,
  },
  { name: "new", description: "Start a new thread", always: false },
  { name: "quit", description: "Leave vtx", always: true },
];
type Command = (typeof COMMANDS)[number];

const NAME_TAG = styleText(["blue", "bold"], " vtx"); // the blue you speak in

const SPINNER = ["⣾", "⣽", "⣻", "⢿", "⡿", "⣟", "⣯", "⣷"]; // always nearly full
const SPIN_MS = 80;

// The mouse pointer: a terminal shows an arrow over an app that takes clicks,
// but here you can select text.
const TEXT_POINTER = "\u001b]22;text\u001b\\";
const HAND_POINTER = "\u001b]22;pointer\u001b\\"; // over a link
const USUAL_POINTER = "\u001b]22;\u001b\\";

const LIST_HINT = "↑↓ to move · Enter to pick · Esc to go back";

// The chat, full screen: the thread, the input box, and a line about the
// model, the cost and the context left. Resolves when you leave.
type ChatInput = {
  resources: Resources;
  context: Context;
  id: string | null; // null: a new thread, made with the first message
  modelName: string | null; // null: the last one used
  signal: AbortSignal; // vtx is quitting
  terminal: Terminal;
  openLink: (url: string) => void; // in the browser
};
async function chat(input: ChatInput): Promise<void> {
  const { resources, context } = input;
  let { id } = input;
  let work: AbortController | null = null;
  let reply: { text: string; view: Markdown } | null = null;

  const listed = await model.list({ resources, context, input: {} });
  if (!listed.ok) {
    throw new Error(listed.error.message);
  }
  const models = listed.value;

  // The model a thread was using, or null when your keys no longer have it.
  const modelOf = async (threadId: string | null): Promise<string | null> => {
    const last = await thread.lastModel({
      resources,
      context,
      input: { id: threadId },
    });
    const found = models.find((each: Model): boolean => {
      return last.ok && each.name === last.value;
    });
    return found?.name ?? null;
  };
  const [first] = models;
  if (first === undefined) {
    throw new Error("Add an API key to vtx's .env first: see .env.example.");
  }
  let modelName = input.modelName ?? (await modelOf(id)) ?? first.name;

  // From top to bottom: what's said, and the input box with a
  // line above and below it.
  setKeybindings(KEYS);
  const tui = new TuiAltScreen(input.terminal, true, undefined, {
    copyOnSelect: false,
    // A link's address is the model's words: only web pages are opened.
    openUrl: (url: string): void => {
      if (isWebLink(url)) {
        input.openLink(url);
      }
    },
  });
  const said = new Container();
  const above = new SplitLine(); // the model, the thread's cost, the context left
  const below = new SplitLine(); // the folder
  const editor = new MessageBox(
    tui,
    { borderColor: gray, selectList: listTheme },
    { paddingX: 1 }, // in line with the thread above
  );
  // Tab completes file names.
  editor.setAutocompleteProvider(
    new CombinedAutocompleteProvider([], context.cwd),
  );
  // Two lines below the last reply, as between messages. One scrolls away with
  // it; the other keeps the text off the line above the input box.
  const transcript = new Container();
  transcript.addChild(said);
  transcript.addChild(new Spacer(1));
  const scroll = new ScrollView(transcript, { follow: "end", primary: true });
  const main = new VStack([
    { component: scroll, basis: 0, grow: 1 },
    { component: new Spacer(1), shrink: 0 },
    { component: above, shrink: 0 },
    { component: editor, shrink: 0 },
    { component: below, shrink: 0 },
  ]);

  // The chat, or a screen of its own in its place. The chat is as you left it
  // when you come back.
  let goBack: (() => void) | null = null; // what Esc does on its own screen
  const showChat = (): void => {
    goBack = null;
    tui.resetTextSelection();
    tui.setLayoutRoot(main);
    tui.setFocus(editor);
    tui.requestRender();
  };
  type ScreenInput = {
    title: string;
    view: Component;
    hint: string;
    onBack: () => void;
  };
  const showScreen = ({ title, view, hint, onBack }: ScreenInput): void => {
    goBack = onBack;
    tui.resetTextSelection();
    tui.setLayoutRoot(
      new VStack([
        { component: new Spacer(1), shrink: 0 },
        { component: new Text(bold(title), 1, 0), shrink: 0 },
        { component: new Spacer(1), shrink: 0 },
        { component: view, basis: 0, grow: 1 },
        { component: new Text(gray(hint), 1, 0), shrink: 0 },
      ]),
    );
    tui.setFocus(view);
    tui.requestRender();
  };

  // Everything said goes through here, so the space between is always right:
  // two lines before you speak, none between tools, one for the rest.
  type Kind = "yours" | "reply" | "tool" | "model" | "note";
  let last: Kind | null = null;
  const add = (kind: Kind, view: Component): void => {
    let gap = 1;
    if (kind === "yours" && last !== null) {
      gap = 2;
    }
    if (kind === "tool" && last === "tool") {
      gap = 0;
    }
    if (gap > 0) {
      said.addChild(new Spacer(gap));
    }
    said.addChild(view);
    last = kind;
    if (kind !== "reply") {
      reply = null; // the model's next words go below this
    }
    tui.requestRender();
  };
  let strip: RgbColor | null = null; // behind your messages
  const readColors = async (): Promise<void> => {
    const use = (colors: TerminalColors): void => {
      strip = stripFor(colors);
      tui.requestRender();
    };
    use(await tui.queryTerminalColors({ timeoutMs: 200, onLateReply: use }));
  };
  const say = (text: string): void => {
    add("note", new Text(text, 1, 0));
  };
  const sayYours = (text: string): void => {
    spentUsd = 0;
    add(
      "yours",
      new YourMessage(safe(text), (): RgbColor | null => {
        return strip;
      }),
    );
  };
  const sayTool = (call: { name: string; input: unknown }): Row => {
    const steps = callSteps(call.input);
    const view = new Row({ name: safe(call.name), lines: steps });
    add("tool", view);
    return view;
  };
  let calling: Row | null = null; // the one running now
  const sayReply = (text: string): void => {
    if (reply === null) {
      reply = { text: "", view: new Markdown("", 1, 0, markdownTheme) };
      add("reply", reply.view);
    }
    reply.text += text;
    reply.view.setText(safe(reply.text));
    tui.requestRender();
  };
  // Which model answered and what the whole answer cost, tools and all:
  // under its end, not after every call.
  let spentUsd = 0;
  const sayModel = (call: ModelCall): void => {
    spentUsd += call.costUsd;
    if (call.finishReason !== "tool-calls") {
      const rows = new Container();
      rows.addChild(new Row({ name: "model", lines: [call.modelName] }));
      rows.addChild(new Row({ name: "cost", lines: [dollars(spentUsd)] }));
      add("model", rows);
    }
  };

  const sayCompacted = ({
    beforeTokens,
    afterTokens,
    call,
  }: Compaction): void => {
    spentUsd += call.costUsd;
    const size = `${thousands(beforeTokens)} → ${thousands(afterTokens)} tokens`;
    const lines = [size, `cost ${dollars(call.costUsd)}`];
    add("tool", new Row({ name: "compact", lines }));
  };

  // An image in the box, and a model that can't see it.
  const cantSee = (text: string): boolean => {
    const current = models.find((found: Model): boolean => {
      return found.name === modelName;
    });
    return current?.seesImages === false && hasImage(text);
  };

  // Above the input box: vtx, or that it's working and how to stop it, or that
  // the model can't see your image, and the thread's numbers.
  let numbers = "";
  let spin = 0;
  let doingNow: "working" | "compacting" = "working";
  const showAbove = (): void => {
    let left = NAME_TAG;
    let keep: "left" | "right" = "right";
    if (work !== null) {
      const frame = SPINNER[spin % SPINNER.length] ?? "";
      const spinner = styleText("blue", ` ${frame}`);
      const doing = styleText("blue", ` is ${doingNow}`);
      left = `${spinner}${NAME_TAG}${doing}${gray(" · Esc to stop")}`;
      keep = "left";
    } else if (cantSee(editor.getExpandedText())) {
      const problem = styleText("red", ` ${modelName} can't see images`);
      left = `${problem}${gray(" · Enter to switch")}`;
      keep = "left";
    }
    above.set({ left, right: gray(numbers), keep });
    tui.requestRender();
  };

  const showStatus = async (): Promise<void> => {
    let costUsd = 0;
    let usedTokens = 0;
    if (id !== null) {
      const used = await thread.usage({ resources, context, input: { id } });
      if (used.ok) {
        costUsd = used.value.costUsd;
        usedTokens = used.value.contextTokens;
      }
    }
    const parts = [modelName, `${dollars(costUsd)} total`];
    const current = models.find((found: Model): boolean => {
      return found.name === modelName;
    });
    if (current !== undefined) {
      const contextTokens = limitOf({ model: current });
      parts.push(`${contextLeft({ usedTokens, contextTokens })}% left`);
    }
    numbers = parts.join(" · ");
    showAbove();
    below.set({
      left: "",
      right: gray(shortPath(context.cwd)),
      keep: "right",
    });
    tui.requestRender();
  };

  const showUsage = async (): Promise<void> => {
    const asked = [{ title: "All threads", id: null as string | null }];
    if (id !== null) {
      asked.unshift({ title: "This thread", id });
    }
    const parts: Array<{ title: string; usage: Usage }> = [];
    for (const { title, id: threadId } of asked) {
      const used = await thread.usage({
        resources,
        context,
        input: { id: threadId },
      });
      if (used.ok) {
        parts.push({ title, usage: used.value });
      }
    }
    const view = new Text(usageWords(parts), 1, 0);
    showScreen({
      title: "Usage",
      view,
      hint: "Esc to go back",
      onBack: (): void => {
        pickCommand("usage");
      },
    });
  };

  type PickInput = {
    title: string;
    items: Array<SelectItem>;
    heading: string;
    current: string | null;
    onPick: (value: string) => Promise<void>;
    from: string | null; // the command to go back to, or null for the chat
  };
  const pick = ({
    title,
    items,
    heading,
    current,
    onPick,
    from,
  }: PickInput): void => {
    const onBack = (): void => {
      if (from === null) {
        return showChat();
      }
      pickCommand(from);
    };
    const view = new Picker({
      items,
      heading,
      current,
      prompt: "",
      placeholder: "Type to search",
      rows: rowsForList(),
      theme: listTheme,
      onPick: (value: string): void => {
        showChat();
        run(onPick(value));
      },
      onErase: (): void => {},
    });
    showScreen({ title, view, hint: LIST_HINT, onBack });
  };

  // What the title, the search line and the hint leave.
  const rowsForList = (): number => {
    return Math.max(3, input.terminal.rows - 8);
  };

  // Every command, on "/". Esc puts what you typed in the input box, for a
  // message that starts with a path.
  const pickCommand = (current: string | null): void => {
    const usable = COMMANDS.filter((command: Command): boolean => {
      return work === null || command.always;
    });
    const view = new Picker({
      items: usable.map(({ name, description }: Command): SelectItem => {
        return { value: name, label: name, description };
      }),
      heading: "",
      current,
      prompt: "/",
      placeholder: "",
      rows: rowsForList(),
      theme: listTheme,
      onPick: (name: string): void => {
        run(runCommand(name));
      },
      onErase: showChat,
    });
    const onBack = (): void => {
      editor.setText(`/${view.typed}`);
      showChat();
    };
    showScreen({ title: "Commands", view, hint: LIST_HINT, onBack });
  };

  type PickModelInput = { from: string | null; offered: Array<Model> };
  const pickModel = ({ from, offered }: PickModelInput): void => {
    const items = offered.map((found: Model): SelectItem => {
      const { name } = found;
      return { value: name, label: name, description: modelWords(found) };
    });
    const onPick = async (name: string): Promise<void> => {
      modelName = name;
      await showStatus();
    };
    const title = "Pick a model, priced per million tokens";
    const heading = MODEL_HEADING;
    pick({ title, items, heading, current: modelName, onPick, from });
  };

  // Before sending an image to a model that can't see it. What you typed stays
  // in the box, to send once you've switched.
  const switchToSee = (text: string): void => {
    editor.setText(text);
    const offered = models.filter((found: Model): boolean => {
      return found.seesImages;
    });
    if (offered.length === 0) {
      const needed = "Add an API key for Claude, GPT, Gemini or Grok.";
      return say(gray(`None of your models can see images. ${needed}`));
    }
    pickModel({ from: null, offered });
  };

  const pickThread = async (): Promise<void> => {
    const found = await thread.list({ resources, context, input: {} });
    if (!found.ok || found.value.length === 0) {
      showChat();
      say(gray("There are no threads in this folder yet."));
      return;
    }
    const items = found.value.map((each: ThreadSummary): SelectItem => {
      return {
        value: each.id,
        label: titleWords(each.title),
        description: when(each.updatedAt),
      };
    });
    const title = "Threads in this folder";
    const onPick = async (threadId: string): Promise<void> => {
      await showThread(threadId);
      modelName = (await modelOf(threadId)) ?? modelName;
      await showStatus();
    };
    pick({ title, items, heading: "", current: id, onPick, from: "threads" });
  };

  // Shows a thread from its start, or an empty one for null.
  const showThread = async (threadId: string | null): Promise<void> => {
    id = threadId;
    reply = null;
    last = null;
    said.clear();
    if (threadId !== null) {
      const saved = await thread.entries({
        resources,
        context,
        input: { id: threadId },
      });
      if (saved.ok) {
        const calls = new Map<string, Row>();
        for (const entry of saved.value) {
          if (entry.type === "message") {
            sayAgain({
              message: entry.message,
              sayYours,
              sayReply,
              sayTool,
              calls,
            });
          }
          if (entry.type === "spending") {
            spentUsd += entry.spending.costUsd;
          }
          if (entry.type === "modelCall") {
            sayModel(entry.call);
          }
          if (entry.type === "compaction") {
            sayCompacted(entry.compaction);
          }
        }
      }
    }
    scroll.scrollToEnd();
  };

  const onEvent = (event: ThreadEvent): void => {
    if (event.type === "text") {
      sayReply(event.text);
    }
    if (event.type === "toolCall") {
      calling = sayTool(event);
    }
    if (event.type === "toolResult" && !event.ok) {
      calling?.addLine(safe(firstLine(event.output)));
      tui.requestRender();
    }
    if (event.type === "spending") {
      spentUsd += event.spending.costUsd;
    }
    if (event.type === "compacting") {
      doingNow = "compacting";
      showAbove();
    }
    if (event.type === "compacted") {
      doingNow = "working";
      sayCompacted(event.compaction);
      run(showStatus());
    }
    if (event.type === "modelCall") {
      sayModel(event.call);
      run(showStatus());
    }
  };

  // Runs one piece of work, with the spinner, until it's done or stopped.
  type Work = (signal: AbortSignal) => Promise<Result<null>>;
  const during = async (task: Work): Promise<void> => {
    const stop = new AbortController();
    work = stop;
    doingNow = "working";
    editor.disableSubmit = true; // you can type the next one meanwhile
    const spinning = setInterval((): void => {
      spin += 1;
      showAbove();
    }, SPIN_MS);
    showAbove();
    scroll.scrollToEnd(); // to see it, wherever you had scrolled to
    try {
      const done = await task(stop.signal);
      if (!done.ok) {
        say(styleText("red", safe(done.error.message)));
      }
    } finally {
      clearInterval(spinning);
      editor.disableSubmit = false;
      work = null;
      showAbove();
    }
  };

  const send = async (text: string): Promise<void> => {
    editor.addToHistory(text);
    sayYours(text);
    await during(async (signal: AbortSignal): Promise<Result<null>> => {
      if (id === null) {
        const created = await thread.create({ resources, context, input: {} });
        if (!created.ok) {
          return created;
        }
        id = created.value.id;
      }
      return await thread.send({
        resources,
        context,
        input: { id, modelName, text, signal, onEvent },
      });
    });
  };

  const compactNow = async (): Promise<void> => {
    const threadId = id;
    if (threadId === null) {
      return say(gray("There is nothing to compact yet."));
    }
    await during(async (signal: AbortSignal): Promise<Result<null>> => {
      return await thread.compact({
        resources,
        context,
        input: { id: threadId, modelName, signal, onEvent },
      });
    });
  };

  const runCommand = async (name: string): Promise<void> => {
    if (name === "model") {
      return pickModel({ from: "model", offered: models });
    }
    if (name === "usage") {
      return await showUsage();
    }
    if (name === "threads") {
      return await pickThread();
    }
    showChat();
    if (name === "new") {
      await showThread(null);
      return await showStatus();
    }
    if (name === "compact") {
      return await compactNow();
    }
    if (name === "quit") {
      return leave();
    }
    say(gray(`There is no /${name}. Type / to see the commands.`));
  };

  const submit = async (text: string): Promise<void> => {
    if (text === "") {
      return;
    }
    if (cantSee(text)) {
      return switchToSee(text);
    }
    // Only a lone /word is a command: "/tmp/a.txt is empty" is a message.
    if (!/^\/\w+$/.test(text)) {
      return await send(text);
    }
    return await runCommand(text.slice(1));
  };

  // Leaving waits for the work to stop, so no command is left running. An
  // error in any of it ends the chat, and is thrown once the screen is back.
  const running = new Set<Promise<void>>();
  const left = Promise.withResolvers<void>();
  const run = (task: Promise<void>): void => {
    const tracked = task.catch(left.reject).finally((): void => {
      running.delete(tracked);
    });
    running.add(tracked);
  };
  const leave = (): void => {
    work?.abort();
    left.resolve();
  };

  // Then unselects it, so the next Ctrl+C stops or leaves as usual.
  const copySelection = async (): Promise<void> => {
    const copied = tui.copyActiveSelectionToClipboard();
    tui.resetTextSelection();
    tui.requestRender();
    await copied;
  };

  editor.onSubmit = (text: string): void => {
    run(submit(text));
  };
  editor.onChange = showAbove;
  // The hand over a link, as in a browser.
  let isOverLink = false;
  main.handleMouse = (event: TuiMouseEvent): undefined => {
    if (event.type !== "move") {
      return;
    }
    const row = tui.getScreenLines()[event.screenY] ?? "";
    const isLink = isWebLink(getOsc8LinkAtColumn(row, event.screenX) ?? "");
    if (isLink === isOverLink) {
      return;
    }
    isOverLink = isLink;
    let pointer = TEXT_POINTER;
    if (isLink) {
      pointer = HAND_POINTER;
    }
    input.terminal.write(pointer);
  };

  tui.addInputListener((key: string): TuiInputListenerResult => {
    // Some terminals also say when a key is let go: that's not a second press.
    if (isKeyRelease(key)) {
      return undefined;
    }
    const isCopy = matchesKey(key, "super+c") || matchesKey(key, "ctrl+c");
    if (isCopy && tui.hasActiveSelection()) {
      run(copySelection());
      return { consume: true };
    }
    if (goBack !== null && matchesKey(key, "escape")) {
      goBack();
      return { consume: true };
    }
    if (goBack !== null && matchesKey(key, "ctrl+c")) {
      showChat();
      return { consume: true };
    }
    if (goBack === null && key === "/" && editor.getText() === "") {
      pickCommand(null);
      return { consume: true };
    }
    if (matchesKey(key, "escape") && !editor.isShowingAutocomplete()) {
      work?.abort();
    }
    if (matchesKey(key, "ctrl+c")) {
      if (work !== null) {
        work.abort();
      } else if (editor.getText() === "") {
        leave();
      } else {
        editor.setText("");
        tui.requestRender();
      }
      return { consume: true };
    }
    if (matchesKey(key, "ctrl+d") && editor.getText() === "") {
      leave();
      return { consume: true };
    }
    return undefined;
  });
  input.signal.addEventListener("abort", leave);

  tui.start();
  input.terminal.write(TEXT_POINTER);
  showChat();
  run(readColors());
  try {
    await showThread(id);
    await showStatus();
    if (input.signal.aborted) {
      leave();
    }
    await left.promise;
  } finally {
    await Promise.all(running);
    // Only the thread stays in the terminal after the screen closes.
    tui.setLayoutRoot(said);
    input.terminal.write(USUAL_POINTER);
    tui.stop();
  }
}

// A saved message, shown as it was when it happened.
type SayAgainInput = {
  message: ModelMessage;
  sayYours: (text: string) => void;
  sayReply: (text: string) => void;
  sayTool: (call: { name: string; input: unknown }) => Row;
  calls: Map<string, Row>; // by id: a failure comes in a later message
};
function sayAgain({
  message,
  sayYours,
  sayReply,
  sayTool,
  calls,
}: SayAgainInput): void {
  const { role, content } = message;
  if (typeof content === "string") {
    if (role === "user") {
      sayYours(content);
    }
    if (role === "assistant") {
      sayReply(content);
    }
    return;
  }
  for (const part of content) {
    if (part.type === "text") {
      sayReply(part.text);
    }
    if (part.type === "tool-call") {
      const view = sayTool({ name: part.toolName, input: part.input });
      calls.set(part.toolCallId, view);
    }
    if (part.type === "tool-result" && part.output.type === "error-text") {
      calls.get(part.toolCallId)?.addLine(safe(firstLine(part.output.value)));
    }
  }
}

// The terminal's own colors, so it fits a light or a dark one. In Ice, our
// theme, this gray is a soft blue.
function gray(text: string): string {
  return styleText("gray", text);
}

function bold(text: string): string {
  return styleText("bold", text);
}

function cyan(text: string): string {
  return styleText("cyan", text);
}

const listTheme: SelectListTheme = {
  selectedPrefix: cyan,
  selectedText: cyan,
  description: gray,
  scrollInfo: gray,
  noMatch: gray,
};

const markdownTheme: MarkdownTheme = {
  heading: bold,
  link: cyan,
  linkUrl: gray,
  code: cyan,
  codeBlock: (text: string): string => {
    return text;
  },
  codeBlockBorder: gray,
  quote: gray,
  quoteBorder: gray,
  hr: gray,
  listBullet: gray,
  bold,
  italic: (text: string): string => {
    return styleText("italic", text);
  },
  strikethrough: (text: string): string => {
    return styleText("strikethrough", text);
  },
  underline: (text: string): string => {
    return styleText("underline", text);
  },
};

export { chat };
