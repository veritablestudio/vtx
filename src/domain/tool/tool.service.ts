import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, dirname, resolve } from "node:path";
import { failure, success, type Failure, type Result } from "@veritable/vhs";
import { prettifyError, ZodError } from "zod";
import type { ServiceInput } from "../../app/context.ts";
import {
  ToolBashInput,
  ToolEditInput,
  ToolReadInput,
  ToolWriteInput,
} from "./tool.schema.ts";
import { imageFrom, isImage, pathOf, type ToolImage } from "./tool.util.ts";

const READ_LINES = 2000; // a page, when no limit is given
const LINE_CHARS = 2000; // a longer line is cut, with a note
const OUTPUT_CHARS = 30_000; // a command's output: the end, where errors are
const TIMEOUT_SECONDS = 120; // a command's, when none is given
const CLOSE_MS = 1000; // how long a finished command's last output may take

// Each tool answers in words, or with an image it read. Failures are words too:
// the model reads them, so they say what to do next.

// Runs the tool a model asked for. Its input is whatever the model wrote, so
// it's checked here.
type ToolCallInput = {
  name: string;
  input: unknown;
  signal: AbortSignal;
  env: Record<string, string>; // for the commands bash runs
  seesImages: boolean; // the model that asked
};
async function call({
  resources,
  context,
  input: asked,
}: ServiceInput<ToolCallInput>): Promise<Result<string | ToolImage>> {
  const { signal, env, seesImages } = asked;
  if (signal.aborted) {
    return failure({
      category: "unavailable",
      code: "stopped",
      message: "Not run: the person stopped you first.",
    });
  }
  try {
    if (asked.name === "read") {
      const input = ToolReadInput.parse(asked.input);
      if (isImage(input.path)) {
        const looked = { path: input.path, seesImages };
        return await look({ resources, context, input: looked });
      }
      return await read({ resources, context, input });
    }
    if (asked.name === "write") {
      const input = ToolWriteInput.parse(asked.input);
      return await write({ resources, context, input });
    }
    if (asked.name === "edit") {
      const input = ToolEditInput.parse(asked.input);
      return await edit({ resources, context, input });
    }
    if (asked.name === "bash") {
      const input = ToolBashInput.parse(asked.input);
      return await bash({
        resources,
        context,
        input: { ...input, signal, env },
      });
    }
  } catch (error) {
    if (error instanceof ZodError) {
      return failure({
        category: "badRequest",
        code: "badToolInput",
        message: `That input doesn't fit ${asked.name}. ${prettifyError(error)}`,
      });
    }
    throw error;
  }
  return failure({
    category: "notFound",
    code: "toolNotFound",
    message: `There is no tool called ${asked.name}.`,
  });
}

// One page of a text file, with line numbers.
async function read({
  context,
  input,
}: ServiceInput<ToolReadInput>): Promise<Result<string>> {
  const file = await textOf({ cwd: context.cwd, path: input.path });
  if (!file.ok) {
    return file;
  }
  if (file.value === "") {
    return success({ value: `${input.path} is empty.` });
  }
  const lines = file.value.split("\n");
  if (file.value.endsWith("\n")) {
    lines.pop(); // the last newline ends the last line, it starts no new one
  }
  const first = input.offset ?? 1;
  if (first > lines.length) {
    return failure({
      category: "badRequest",
      code: "pastTheEnd",
      message: `${input.path} has only ${lines.length} lines.`,
    });
  }
  const last = Math.min(first - 1 + (input.limit ?? READ_LINES), lines.length);
  const page: Array<string> = [];
  for (const [index, line] of lines.slice(first - 1, last).entries()) {
    page.push(`${first + index}\t${shortened({ line })}`);
  }
  if (last < lines.length) {
    page.push(
      `[Lines ${first}-${last} of ${lines.length}. Read on with offset ${last + 1}.]`,
    );
  }
  return success({ value: page.join("\n") });
}

// An image file, for a model that can see it.
type LookInput = { path: string; seesImages: boolean };
async function look({
  context,
  input,
}: ServiceInput<LookInput>): Promise<Result<ToolImage>> {
  const { path } = input;
  if (!input.seesImages) {
    return failure({
      category: "badRequest",
      code: "cantSeeImages",
      message: `${path} is an image, and this model can't see images here. Tell the person: one from Claude, GPT, Gemini or Grok can, with /model.`,
    });
  }
  const file = await pathOf({ cwd: context.cwd, path });
  try {
    await readFile(file);
  } catch (error) {
    return fileFailure({ path, error });
  }
  const image = await imageFrom(file);
  if (image === null) {
    return failure({
      category: "badRequest",
      code: "notImage",
      message: `${path} can't be opened as an image.`,
    });
  }
  return success({ value: image });
}

// A whole file, new or replaced, and the folders it needs.
async function write({
  context,
  input,
}: ServiceInput<ToolWriteInput>): Promise<Result<string>> {
  const path = resolve(context.cwd, input.path);
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, input.content);
  } catch (error) {
    return fileFailure({ path: input.path, error });
  }
  return success({ value: `Wrote ${input.path}.` });
}

// Exact text replaced in one file: once, unless replaceAll says otherwise.
async function edit({
  resources,
  context,
  input,
}: ServiceInput<ToolEditInput>): Promise<Result<string>> {
  const { path, oldText, newText } = input;
  const file = await textOf({ cwd: context.cwd, path });
  if (!file.ok) {
    return file;
  }
  const pieces = file.value.split(oldText);
  const count = pieces.length - 1;
  if (count === 0) {
    return failure({
      category: "badRequest",
      code: "textNotFound",
      message: `That text is not in ${path}. Read it again to see what is there.`,
    });
  }
  if (count > 1 && input.replaceAll !== true) {
    return failure({
      category: "badRequest",
      code: "textRepeats",
      message: `That text appears ${count} times in ${path}. Give more of it, or set replaceAll.`,
    });
  }
  const written = await write({
    resources,
    context,
    input: { path, content: pieces.join(newText) },
  });
  if (!written.ok) {
    return written;
  }
  return success({ value: `Edited ${path}, places changed: ${count}.` });
}

// One shell command, run to its end. Nothing outlives it: whatever it leaves
// running is stopped. A command that says no (exit code 1) still ran, so
// that's a success; a failure is one that couldn't start or took too long.
type BashInput = ToolBashInput & {
  signal?: AbortSignal;
  env?: Record<string, string>;
};
async function bash({
  resources,
  context,
  input,
}: ServiceInput<BashInput>): Promise<Result<string>> {
  const seconds = input.timeoutSeconds ?? TIMEOUT_SECONDS;
  let ended: CommandEnd;
  try {
    ended = await runCommand({
      command: input.command,
      cwd: context.cwd,
      env: {
        ...process.env,
        ...input.env,
        PATH: `${resources.bin}${delimiter}${process.env.PATH ?? ""}`,
      },
      timeoutMs: seconds * 1000,
      signal: input.signal,
    });
  } catch (error) {
    return fileFailure({ path: context.cwd, error });
  }
  const parts: Array<string> = [];
  if (ended.output !== "") {
    parts.push(ended.output.trimEnd());
  }
  if (input.signal?.aborted) {
    parts.push("[The person stopped it.]");
    return failure({
      category: "unavailable",
      code: "stopped",
      message: parts.join("\n"),
    });
  }
  if (ended.timedOut) {
    parts.push(`[Stopped: it took longer than ${seconds} seconds.]`);
    return failure({
      category: "unavailable",
      code: "commandTimedOut",
      message: parts.join("\n"),
    });
  }
  if (ended.signal !== null) {
    parts.push(`[Ended by ${ended.signal}.]`);
  } else if (ended.exitCode !== 0) {
    parts.push(`[Exit code ${ended.exitCode}.]`);
  }
  if (parts.length === 0) {
    parts.push("[Done, with no output.]");
  }
  return success({ value: parts.join("\n") });
}

// Runs a command in a process group of its own, so that stopping the group
// stops everything the command started.
type RunCommandInput = {
  command: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  signal: AbortSignal | undefined;
};
type CommandEnd = {
  output: string; // stdout and stderr, in the order they came
  exitCode: number | null; // null when a signal ended it
  signal: string | null;
  timedOut: boolean;
};
function runCommand(input: RunCommandInput): Promise<CommandEnd> {
  return new Promise((done, failed): void => {
    const child = spawn("/bin/zsh", ["-c", input.command], {
      cwd: input.cwd,
      env: input.env,
      detached: true, // its own process group
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let isCut = false;
    const collect = (text: string): void => {
      output += text;
      if (output.length > OUTPUT_CHARS) {
        output = output.slice(-OUTPUT_CHARS);
        isCut = true;
      }
    };
    child.stdout.setEncoding("utf8").on("data", collect);
    child.stderr.setEncoding("utf8").on("data", collect);

    let timedOut = false;
    const timer = setTimeout((): void => {
      timedOut = true;
      stopGroup({ pid: child.pid });
    }, input.timeoutMs);

    const stop = (): void => {
      stopGroup({ pid: child.pid });
    };
    input.signal?.addEventListener("abort", stop, { once: true });

    child.once("error", (error: Error): void => {
      clearTimeout(timer); // it never started
      input.signal?.removeEventListener("abort", stop);
      failed(error);
    });
    // "exit" is the shell itself ending; "close" is its output ending, which
    // a program that left the group could hold open for good.
    child.once("exit", (): void => {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", stop);
      stop();
      const giveUp = setTimeout((): void => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, CLOSE_MS);
      child.once("close", (exitCode: number | null, signal): void => {
        clearTimeout(giveUp);
        if (isCut) {
          output = `[Only the last ${OUTPUT_CHARS} characters.]\n${output}`;
        }
        done({ output, exitCode, signal, timedOut });
      });
    });
  });
}

// Stops a process group, if anything in it still runs.
type StopGroupInput = { pid: number | undefined };
function stopGroup(input: StopGroupInput): void {
  if (input.pid === undefined) {
    return;
  }
  try {
    process.kill(-input.pid, "SIGKILL"); // minus: the whole group
  } catch {
    // Nothing left to stop.
  }
}

// A file's text, or why it can't be read.
type TextInput = { cwd: string; path: string };
async function textOf(input: TextInput): Promise<Result<string>> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(resolve(input.cwd, input.path));
  } catch (error) {
    return fileFailure({ path: input.path, error });
  }
  try {
    // ignoreBOM keeps a file's byte order mark, so an edit doesn't drop it.
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const text = decoder.decode(bytes);
    if (!text.includes("\0")) {
      return success({ value: text });
    }
  } catch {
    // Not UTF-8, so not text: answered below.
  }
  return failure({
    category: "badRequest",
    code: "notText",
    message: `${input.path} is not a text file (${bytes.length} bytes).`,
  });
}

type ShortenedInput = { line: string };
function shortened(input: ShortenedInput): string {
  if (input.line.length <= LINE_CHARS) {
    return input.line;
  }
  return `${input.line.slice(0, LINE_CHARS)} [line cut]`;
}

// What went wrong with a file, in words.
type FileFailureInput = { path: string; error: unknown };
function fileFailure({ path, error }: FileFailureInput): Failure {
  if (!(error instanceof Error) || !("code" in error)) {
    throw error; // not the file's fault: a bug of ours
  }
  if (error.code === "ENOENT") {
    return failure({
      category: "notFound",
      code: "fileNotFound",
      message: `There is no file at ${path}.`,
    });
  }
  if (error.code === "EISDIR") {
    return failure({
      category: "badRequest",
      code: "isFolder",
      message: `${path} is a folder. List it with bash.`,
    });
  }
  return failure({
    category: "badRequest",
    code: "fileError",
    message: `${path}: ${error.message}`,
  });
}

// What the model can do on your Mac.
const tool = { call, read, look, write, edit, bash };

export { tool };
