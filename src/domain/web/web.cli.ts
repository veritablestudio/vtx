import { parseArgs } from "node:util";
import { failure, success, type Result } from "@veritable/vhs";
import { prettifyError } from "zod";
import type { Context, Resources } from "../../app/context.ts";
import { WebReadInput, WebSearchInput, type WebPage } from "./web.schema.ts";
import { web } from "./web.service.ts";

const READ_CHARS = 24_000; // of pages in all, unless --all: what bash can show

const HELP = `vtx web search "what you want to know"
  --query "two or three keywords"   again for more; two or three work best
  --site nodejs.org                 only this site; again for more
  --after 2026-12-01                published since
  --country us                      results for a country
  --fresh                           read live, for news and prices; slower
  --deep                            a better search, at five times the price

vtx web read https://example.com/a https://example.com/b
  --all                             all of a long page: save it, or grep it`;

// "vtx web ...": what it prints, and what that cost.
type WebCliInput = {
  resources: Resources;
  context: Context;
  args: Array<string>; // after "web"
  modelName: string | null;
  sessionId: string | null;
};
type Printed = { name: string; text: string; costUsd: number };
async function webCli(input: WebCliInput): Promise<Result<Printed>> {
  const [command, ...args] = input.args;
  if (args.includes("--help") || args.includes("-h")) {
    return success({ value: { name: "web help", text: HELP, costUsd: 0 } });
  }
  if (command === "search") {
    return await search({ ...input, args });
  }
  if (command === "read") {
    return await read({ ...input, args });
  }
  if (command === undefined || command === "--help" || command === "-h") {
    return success({ value: { name: "web help", text: HELP, costUsd: 0 } });
  }
  return badUsage(`There is no "vtx web ${command}".`);
}

async function search(input: WebCliInput): Promise<Result<Printed>> {
  const { resources, context, modelName, sessionId } = input;
  const { values: flags, positionals } = parseArgs({
    args: input.args,
    allowPositionals: true,
    options: {
      query: { type: "string", short: "q", multiple: true, default: [] },
      site: { type: "string", multiple: true, default: [] },
      after: { type: "string" },
      country: { type: "string" },
      fresh: { type: "boolean", default: false },
      deep: { type: "boolean", default: false },
    },
  });
  const asked = WebSearchInput.safeParse({
    modelName,
    sessionId,
    objective: positionals.join(" ") || flags.query.join("; "),
    queries: flags.query,
    sites: flags.site,
    after: flags.after,
    country: flags.country,
    isFresh: flags.fresh,
    isDeep: flags.deep,
  });
  if (!asked.success) {
    return badUsage(prettifyError(asked.error));
  }
  const found = await web.search({ resources, context, input: asked.data });
  if (!found.ok) {
    return found;
  }
  const { pages, costUsd } = found.value;
  let text = pages.map(pageWords).join("\n\n");
  if (pages.length === 0) {
    text = "Nothing found.";
  }
  return success({ value: { name: "web search", text, costUsd } });
}

async function read(input: WebCliInput): Promise<Result<Printed>> {
  const { resources, context, modelName, sessionId } = input;
  const { values: flags, positionals } = parseArgs({
    args: input.args,
    allowPositionals: true,
    options: { all: { type: "boolean", default: false } },
  });
  const asked = WebReadInput.safeParse({
    modelName,
    sessionId,
    urls: positionals,
  });
  if (!asked.success) {
    return badUsage(prettifyError(asked.error));
  }
  const got = await web.read({ resources, context, input: asked.data });
  if (!got.ok) {
    return got;
  }
  const { pages, failed, costUsd } = got.value;
  const room = Math.floor(READ_CHARS / Math.max(1, pages.length));
  const parts = pages.map((page: WebPage): string => {
    if (flags.all || page.text.length <= room) {
      return pageWords(page);
    }
    const cut = pageWords({ ...page, text: page.text.slice(0, room) });
    return `${cut}\n[The first ${room} of ${page.text.length} characters. --all gives the rest: save it to a file, or grep it.]`;
  });
  for (const { url, reason } of failed) {
    parts.push(`Couldn't read ${url}: ${reason}`);
  }
  const text = parts.join("\n\n");
  return success({ value: { name: "web read", text, costUsd } });
}

function pageWords({ url, title, date, text }: WebPage): string {
  const top = [`## ${title ?? url}`, url];
  if (date !== null) {
    top.push(`Published ${date}`);
  }
  return `${top.join("\n")}\n\n${text}`;
}

function badUsage(message: string): Result<never> {
  return failure({
    category: "badRequest",
    code: "badUsage",
    message: `${message}\n\n${HELP}`,
  });
}

export { webCli };
