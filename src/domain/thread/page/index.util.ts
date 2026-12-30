import { existsSync } from "node:fs";
import { isImage } from "../../tool/tool.util.ts";
import { homedir } from "node:os";
import type { Model } from "../../model/model.schema.ts";
import type { Usage } from "../thread.schema.ts";

// What was used, as one table, so every part shares its columns: a total,
// then a line per model and one for each other thing.
type UsagePart = { title: string; usage: Usage };
function usageWords(parts: Array<UsagePart>): string {
  const rows = [["", "cost", "calls", "in", "cached", "out"]];
  for (const { title, usage } of parts) {
    if (rows.length > 1) {
      rows.push([]); // a gap between parts
    }
    rows.push([title, dollars(usage.costUsd)]);
    for (const { modelName, costUsd, calls, tokens } of usage.models) {
      const read = tokens.input + tokens.cacheWrite + tokens.cacheRead;
      const counts = [calls, read, tokens.cacheRead, tokens.output];
      rows.push([`  ${modelName}`, dollars(costUsd), ...counts.map(count)]);
    }
    for (const { name, costUsd, times } of usage.others) {
      rows.push([`  ${name}`, dollars(costUsd), count(times)]);
    }
  }
  return tableOf(rows);
}

// Rows in columns: the first starts together, the numbers end together.
function tableOf(rows: Array<Array<string>>): string {
  const widths: Array<number> = [];
  for (const row of rows) {
    for (const [index, cell] of row.entries()) {
      widths[index] = Math.max(widths[index] ?? 0, cell.length);
    }
  }
  const lines = rows.map((row): string => {
    const cells = row.map((cell, index): string => {
      const width = widths[index] ?? 0;
      if (index === 0) {
        return cell.padEnd(width);
      }
      return cell.padStart(width);
    });
    return cells.join("   ");
  });
  return lines.join("\n");
}

// What to know about a model before you pick it, in columns under the heading.
const MODEL_HEADING = modelColumns([
  "in",
  "out",
  "context",
  "images",
  "released",
]);
function modelWords(model: Model): string {
  const { prices, contextTokens, seesImages, released } = model;
  let context = thousands(contextTokens);
  if (contextTokens >= 1_000_000) {
    context = `${Math.floor(contextTokens / 1_000_000)}M`;
  }
  let images = "no";
  if (seesImages) {
    images = "yes";
  }
  const day = new Date(released).toLocaleString("en-US", {
    dateStyle: "medium",
    timeZone: "UTC", // or it's the day before, in America
  });
  const input = `$${prices.input.toFixed(2)}`;
  const output = `$${prices.output.toFixed(2)}`.padStart(6);
  return modelColumns([input, output, context, images, day]);
}

// The first can't start with a space: the list would drop it.
function modelColumns(cells: Array<string>): string {
  const widths = [6, 6, 7, 6, 0];
  return cells
    .map((cell: string, index: number): string => {
      return cell.padEnd(widths[index] ?? 0);
    })
    .join("   ");
}

function dollars(usd: number): string {
  if (usd > 0 && usd < 0.0001) {
    return "<$0.0001";
  }
  return `$${usd.toFixed(4)}`;
}

function thousands(tokens: number): string {
  return `${Math.max(1, Math.round(tokens / 1000))}k`;
}

function count(amount: number): string {
  return amount.toLocaleString("en-US");
}

// A folder with your home as "~", the way a shell shows it.
function shortPath(path: string): string {
  const home = homedir();
  if (path === home || path.startsWith(`${home}/`)) {
    return `~${path.slice(home.length)}`;
  }
  return path;
}

// How much of the model's context is free, in whole percents: rounded down,
// so it never promises room that isn't there.
type ContextLeftInput = { usedTokens: number; contextTokens: number };
function contextLeft(input: ContextLeftInput): number {
  const left = 1 - input.usedTokens / input.contextTokens;
  return Math.max(0, Math.floor(left * 100));
}

// When something happened, always the same width: "Dec 28   8:07 PM".
function when(date: string): string {
  const at = new Date(date);
  const day = at.toLocaleString("en-US", { month: "short", day: "numeric" });
  const time = at.toLocaleString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${day.padEnd(6)}  ${time.padStart(8)}`;
}

// What a tool call did, a step per line: its file, or its command laid out.
const MAX_STEPS = 10;
function callSteps(input: unknown): Array<string> {
  if (typeof input !== "object" || input === null) {
    return [""];
  }
  if ("path" in input) {
    return [safe(String(input.path))];
  }
  if (!("command" in input)) {
    return [""];
  }
  const steps = commandSteps(safe(String(input.command)));
  const more = steps.length - MAX_STEPS;
  if (more > 1) {
    return [...steps.slice(0, MAX_STEPS), `… ${more} more lines`];
  }
  return steps;
}

// A chained command with each step on its own line, to read and not to run.
// "&&" and "||" stay, at the end of a line. What we can't be sure about stays
// as it was typed: loops, text blocks (<<), open quotes, commands in quotes.
const WORDS =
  /\\[^]|'[^']*'|"(?:\\[^]|[^"\\])*"|`[^`]*`|(?<=^|[\s;])#.*|&&|\|\||<<|[^]/g;
const BLOCK = /^(?:for|while|until|if|case|select|repeat|function)\b/;
function commandSteps(command: string): Array<string> {
  const asTyped = command.trim().replaceAll("\t", "  ").split("\n");
  const steps: Array<string> = [];
  let step = "";
  let depth = 0; // inside brackets
  const finish = (end: string): void => {
    if (step.trim() !== "") {
      steps.push(`${step.trim()}${end}`);
    }
    step = "";
  };
  for (const [word] of command.matchAll(WORDS)) {
    const isOpen = word === "'" || word === '"' || word === "`";
    const isNested = word.startsWith('"') && /\$\(|`/.test(word);
    if (isOpen || isNested || word === "<<") {
      return asTyped;
    }
    if (word === "(" || word === "{") {
      depth += 1;
    }
    if (word === ")" || word === "}") {
      depth -= 1;
    }
    if (depth === 0 && (word === ";" || word === "\n")) {
      finish("");
    } else if (depth === 0 && (word === "&&" || word === "||")) {
      finish(` ${word}`);
    } else {
      step += word;
    }
  }
  finish("");
  const hasBlock = steps.some((each): boolean => {
    return BLOCK.test(each);
  });
  if (depth !== 0 || hasBlock || steps.length === 0) {
    return asTyped;
  }
  return steps.flatMap((each): Array<string> => {
    return each.replaceAll("\t", "  ").split("\n");
  });
}

function isWebLink(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function firstLine(text: string): string {
  return text.split("\n", 1)[0] ?? "";
}

// A thread's name in the list: its first line, without a pasted prompt mark,
// which would look like the list's own arrow.
function titleWords(text: string): string {
  return safe(firstLine(text.trimStart().replace(/^(?:[›❯>→]\s*)+/u, "")));
}

// Without the invisible characters that could drive the terminal: a file the
// model quotes may hold some. Newlines and tabs stay.
function safe(text: string): string {
  return text.replaceAll(/[^\P{Cc}\n\t]/gu, "");
}

// Whether a message has an image dragged into it: a full path, with "\ " for
// its spaces, to an image that's there. "/logo.png" in a question isn't one.
const FULL_PATH = /(?<![^ \t\n])\/(?:\\.|[^ \t\n\\])+/g;
function hasImage(text: string): boolean {
  return (text.match(FULL_PATH) ?? []).some((found: string): boolean => {
    const path = found.replaceAll(/\\(.)/g, "$1");
    return isImage(path) && existsSync(path);
  });
}

export {
  callSteps,
  contextLeft,
  dollars,
  firstLine,
  hasImage,
  isWebLink,
  MODEL_HEADING,
  modelWords,
  safe,
  shortPath,
  thousands,
  titleWords,
  usageWords,
  when,
};
