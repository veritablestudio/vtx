import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { Context, Resources } from "../../app/context.ts";
import { tool } from "./tool.service.ts";

// Each test gets its own empty project folder. The tools use no resources.
const resources: Resources = {
  folder: "/unused",
  bin: "/unused",
  parallelKey: undefined,
  keys: {
    anthropic: undefined,
    openai: undefined,
    google: undefined,
    xai: undefined,
    together: undefined,
  },
};
let context: Context;
beforeEach(async (): Promise<void> => {
  context = { cwd: await mkdtemp(join(tmpdir(), "vtx-")) };
});
afterEach(async (): Promise<void> => {
  await rm(context.cwd, { recursive: true });
});

type SaveInput = { path: string; content: string | Uint8Array };
async function save(input: SaveInput): Promise<void> {
  await writeFile(join(context.cwd, input.path), input.content);
}
async function saved(path: string): Promise<string> {
  return await readFile(join(context.cwd, path), "utf8");
}

describe("read", () => {
  it("numbers the lines", async () => {
    await save({ path: "song.txt", content: "Tick\n\nBoom\n" });
    const input = { path: "song.txt" };
    expect(await tool.read({ resources, context, input })).toEqual({
      ok: true,
      value: "1\tTick\n2\t\n3\tBoom",
    });
  });

  it("gives one page, and says how to read on", async () => {
    await save({ path: "song.txt", content: "a\nb\nc\nd" });
    const input = { path: "song.txt", offset: 2, limit: 2 };
    expect(await tool.read({ resources, context, input })).toEqual({
      ok: true,
      value: "2\tb\n3\tc\n[Lines 2-3 of 4. Read on with offset 4.]",
    });
  });

  it("takes a full path", async () => {
    await save({ path: "song.txt", content: "Tick" });
    const input = { path: join(context.cwd, "song.txt") };
    const page = await tool.read({
      resources,
      context: { cwd: "/" },
      input,
    });
    expect(page).toEqual({ ok: true, value: "1\tTick" });
  });

  it("says why it can't read something", async () => {
    await save({ path: "data.bin", content: new Uint8Array([137, 80, 0]) });
    await save({ path: "short.txt", content: "one" });
    await mkdir(join(context.cwd, "src"));
    const cases = [
      { input: { path: "gone.txt" }, code: "fileNotFound" },
      { input: { path: "data.bin" }, code: "notText" },
      { input: { path: "src" }, code: "isFolder" },
      { input: { path: "short.txt", offset: 5 }, code: "pastTheEnd" },
    ];
    for (const { input, code } of cases) {
      const page = await tool.read({ resources, context, input });
      expect(page).toMatchObject({ ok: false, error: { code } });
    }
  });
});

describe("an image", () => {
  // The Mac makes one, wider than what we send.
  const make = async (name: string): Promise<void> => {
    const icon =
      "/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericFolderIcon.icns";
    const args = ["-s", "format", "png", "-z", "1000", "2000", icon];
    await promisify(execFile)("/usr/bin/sips", [
      ...args,
      "--out",
      join(context.cwd, name),
    ]);
  };
  type LookInput = { path: string; seesImages?: boolean };
  const look = async ({
    path,
    seesImages = true,
  }: LookInput): ReturnType<typeof tool.call> => {
    const signal = new AbortController().signal;
    const input = {
      name: "read",
      input: { path },
      signal,
      env: {},
      seesImages,
    };
    return await tool.call({ resources, context, input });
  };

  it("comes back shrunk, whatever way its name was written", async () => {
    await make("Screenshot at 9.41\u202fPM.png");
    for (const path of [
      "Screenshot at 9.41\u202fPM.png",
      "Screenshot at 9.41 PM.png", // how a model writes it
      String.raw`Screenshot\ at\ 9.41\ PM.png`, // how a terminal pastes it
    ]) {
      const seen = await look({ path });
      if (!seen.ok || typeof seen.value === "string") {
        throw new Error("No image.");
      }
      expect(seen.value.mediaType).toBe("image/png");
      const png = Buffer.from(seen.value.base64, "base64");
      expect(png.readUInt32BE(16)).toBe(1568); // its width
      expect(png.readUInt32BE(20)).toBe(784);
    }
  });

  it("says why it can't be seen", async () => {
    await save({ path: "broken.png", content: "not one" });
    const cases = [
      { input: { path: "gone.png" }, code: "fileNotFound" },
      { input: { path: "broken.png" }, code: "notImage" },
      {
        input: { path: "broken.png", seesImages: false },
        code: "cantSeeImages",
      },
    ];
    for (const { input, code } of cases) {
      expect(await look(input)).toMatchObject({ ok: false, error: { code } });
    }
  });
});

describe("write", () => {
  it("makes the folders, and replaces what was there", async () => {
    for (const content of ["first", "second"]) {
      const input = { path: "src/deep/song.txt", content };
      expect(await tool.write({ resources, context, input })).toMatchObject({
        ok: true,
      });
      expect(await saved("src/deep/song.txt")).toBe(content);
    }
  });
});

describe("edit", () => {
  it("replaces exact text, whatever characters it has", async () => {
    await save({ path: "a.ts", content: "\uFEFFcost(1);\r\nend\r\n" });
    const input = { path: "a.ts", oldText: "cost(1)", newText: "$&$1" };
    expect(await tool.edit({ resources, context, input })).toMatchObject({
      ok: true,
    });
    expect(await saved("a.ts")).toBe("\uFEFF$&$1;\r\nend\r\n");
  });

  it("changes nothing when the text is missing or repeats", async () => {
    await save({ path: "a.ts", content: "x x" });
    const missing = { path: "a.ts", oldText: "y", newText: "z" };
    expect(
      await tool.edit({ resources, context, input: missing }),
    ).toMatchObject({ ok: false, error: { code: "textNotFound" } });
    const repeated = { path: "a.ts", oldText: "x", newText: "z" };
    expect(
      await tool.edit({ resources, context, input: repeated }),
    ).toMatchObject({ ok: false, error: { code: "textRepeats" } });
    expect(await saved("a.ts")).toBe("x x");
  });

  it("replaces every one with replaceAll", async () => {
    await save({ path: "a.ts", content: "x x" });
    const input = {
      path: "a.ts",
      oldText: "x",
      newText: "z",
      replaceAll: true,
    };
    await tool.edit({ resources, context, input });
    expect(await saved("a.ts")).toBe("z z");
  });
});

describe("bash", () => {
  it("runs in the project folder, and gives back all it printed", async () => {
    await save({ path: "song.txt", content: "Tick" });
    const input = { command: "cat song.txt; sleep 0.1; echo ' Boom' >&2" };
    expect(await tool.bash({ resources, context, input })).toEqual({
      ok: true,
      value: "Tick Boom",
    });
  });

  it("says the exit code when a command says no", async () => {
    const input = { command: "echo no; exit 3" };
    expect(await tool.bash({ resources, context, input })).toEqual({
      ok: true,
      value: "no\n[Exit code 3.]",
    });
  });

  it("stops what a command leaves running", async () => {
    const input = { command: "sleep 30 & echo $!" };
    const ended = await tool.bash({ resources, context, input });
    if (!ended.ok) {
      throw new Error(ended.error.message);
    }
    const pid = Number(ended.value);
    expect(pid).toBeGreaterThan(1);
    await expect
      .poll((): boolean => {
        return isRunning(pid);
      })
      .toBe(false);
  });

  it("doesn't wait for a program that left the group", async () => {
    const command = `perl -MPOSIX -e 'fork and exit; setsid; sleep 4'; echo ok`;
    const startedAt = Date.now();
    const ended = await tool.bash({ resources, context, input: { command } });
    expect(ended).toEqual({ ok: true, value: "ok" });
    expect(Date.now() - startedAt).toBeLessThan(3000);
  });

  it("stops a command that takes too long, and keeps its output", async () => {
    const input = { command: "echo hi; sleep 30", timeoutSeconds: 1 };
    expect(await tool.bash({ resources, context, input })).toMatchObject({
      ok: false,
      error: {
        code: "commandTimedOut",
        message: "hi\n[Stopped: it took longer than 1 seconds.]",
      },
    });
  });

  it("keeps the end of a long output", async () => {
    const input = { command: "seq 1 100000" };
    const ended = await tool.bash({ resources, context, input });
    if (!ended.ok) {
      throw new Error(ended.error.message);
    }
    expect(ended.value.length).toBeLessThan(31_000);
    expect(ended.value).toMatch(/^\[Only the last/);
    expect(ended.value).toMatch(/100000$/);
  });

  it("says so when the project folder is gone", async () => {
    const ended = await tool.bash({
      resources,
      context: { cwd: join(context.cwd, "gone") },
      input: { command: "ls" },
    });
    expect(ended).toMatchObject({ ok: false });
  });
});

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0); // signal 0 only asks
    return true;
  } catch {
    return false;
  }
}
