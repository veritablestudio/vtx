import { appendFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ThreadEntry } from "./thread.schema.ts";

// One file per thread, one entry per line. Add lines, never edit old ones.
type PathInput = { folder: string; threadId: string };
function pathOf(input: PathInput): string {
  return join(input.folder, "threads", `${input.threadId}.jsonl`);
}

// Adds one entry. The newline goes first, so a half-written line can't break
// the next one.
type AppendInput = PathInput & { entry: ThreadEntry };
async function append(input: AppendInput): Promise<void> {
  const path = pathOf(input);
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `\n${JSON.stringify(input.entry)}`, { mode: 0o600 });
}

// Every entry in order, or none when there's no such thread.
async function read(input: PathInput): Promise<Array<ThreadEntry>> {
  const entries: Array<ThreadEntry> = [];
  for (const line of (await textOf(input)).split("\n")) {
    const json = jsonFromLine({ line });
    if (json !== undefined) {
      entries.push(ThreadEntry.parse(json));
    }
  }
  return entries;
}

// Every thread's id, the last one written to first.
type ListInput = { folder: string };
async function list(input: ListInput): Promise<Array<string>> {
  const folder = join(input.folder, "threads");
  await mkdir(folder, { recursive: true });
  const found: Array<{ id: string; writtenAt: number }> = [];
  for (const name of await readdir(folder)) {
    if (name.endsWith(".jsonl")) {
      const { mtimeMs } = await stat(join(folder, name));
      found.push({ id: name.slice(0, -".jsonl".length), writtenAt: mtimeMs });
    }
  }
  found.sort((a, b): number => {
    return b.writtenAt - a.writtenAt;
  });
  return found.map(({ id }): string => {
    return id;
  });
}

async function textOf(input: PathInput): Promise<string> {
  try {
    return await readFile(pathOf(input), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "";
    }
    throw error;
  }
}

// A crash can leave a half-written line, which isn't JSON: skip it.
type LineInput = { line: string };
function jsonFromLine(input: LineInput): unknown {
  try {
    return JSON.parse(input.line);
  } catch {
    return undefined;
  }
}

const threadDb = { append, read, list };

export { threadDb };
