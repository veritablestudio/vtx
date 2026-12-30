#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import { ProcessTerminal } from "@earendil-works/pi-tui";
import { model } from "../domain/model/model.service.ts";
import type { Model } from "../domain/model/model.schema.ts";
import { chat } from "../domain/thread/page/index.tui.ts";
import { thread } from "../domain/thread/thread.service.ts";
import { webCli } from "../domain/web/web.cli.ts";
import type { Context, Resources } from "./context.ts";
import { createResources } from "./resources.ts";

// vtx alone is the chat, about the folder it's started in. With a command, it
// does one thing, prints it and ends: for the agent's bash, scripts and you.
//   vtx                    a new thread
//   vtx --continue         this folder's last thread
//   vtx --model grok-4.7   another model
//   vtx web --help         search and read the web
async function main(): Promise<void> {
  const context: Context = { cwd: process.cwd() };
  const resources = createResources({
    env: { ...process.env, ...(await envFile()) },
  });
  const [command, ...args] = process.argv.slice(2);
  if (command === "web") {
    return await runWeb({ resources, context, args });
  }
  return await runChat({ resources, context });
}

// A web command. Run by the agent, its cost goes to the thread it's for.
type RunInput = { resources: Resources; context: Context };
type RunWebInput = RunInput & { args: Array<string> };
async function runWeb(input: RunWebInput): Promise<void> {
  const { resources, context, args } = input;
  const id = process.env.VTX_THREAD ?? null;
  const printed = await webCli({
    resources,
    context,
    args,
    modelName: process.env.VTX_MODEL ?? null,
    sessionId: id,
  });
  if (!printed.ok) {
    throw new Error(printed.error.message);
  }
  const { name, text, costUsd } = printed.value;
  if (id !== null && costUsd > 0) {
    const spending = { name, costUsd };
    await thread.spend({ resources, context, input: { id, spending } });
  }
  process.stdout.on("error", (): void => {}); // "| head" may stop reading
  process.stdout.write(`${text}\n`);
}

async function runChat({ resources, context }: RunInput): Promise<void> {
  const { values: flags } = parseArgs({
    options: {
      continue: { type: "boolean", short: "c", default: false },
      model: { type: "string", short: "m" },
    },
  });
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("vtx needs a terminal to run in.");
  }
  // The AI SDK would print its warnings over the screen.
  globalThis.AI_SDK_LOG_WARNINGS = false;

  const listed = await model.list({ resources, context, input: {} });
  if (!listed.ok) {
    throw new Error(listed.error.message);
  }
  const names = listed.value.map((found: Model): string => {
    return found.name;
  });
  const modelName = flags.model ?? null;
  if (modelName !== null && !names.includes(modelName)) {
    throw new Error(
      `No ${modelName} here. With your keys: ${names.join(", ")}.`,
    );
  }

  let id: string | null = null;
  if (flags.continue) {
    const latest = await thread.latest({ resources, context, input: {} });
    if (!latest.ok) {
      throw new Error(latest.error.message);
    }
    id = latest.value.id;
  }

  // Told to quit, or its window closed: stop what's running, then leave.
  const quit = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, (): void => {
      quit.abort();
    });
  }
  await chat({
    resources,
    context,
    id,
    modelName,
    signal: quit.signal,
    terminal: new ProcessTerminal(),
    openLink,
  });
}

// Opens a web page in your browser. One that can't open is no reason to stop.
function openLink(url: string): void {
  const child = spawn("/usr/bin/open", [url], { stdio: "ignore" });
  child.on("error", (): void => {});
}

// vtx's own .env, read here and not into process.env: the agent's commands
// inherit that, and shouldn't see the keys. Empty ones don't count.
async function envFile(): Promise<Record<string, string>> {
  const path = join(import.meta.dirname, "..", "..", ".env");
  let text = "";
  try {
    text = await readFile(path, "utf8");
  } catch {
    return {}; // there is none: the shell's keys, if any, are used
  }
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(parseEnv(text))) {
    if (value) {
      env[name] = value;
    }
  }
  return env;
}

try {
  await main();
} catch (error) {
  if (!(error instanceof Error)) {
    throw error;
  }
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
