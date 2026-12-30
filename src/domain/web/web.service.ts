import { failure, success, type Result } from "@veritable/vhs";
import type { ServiceInput } from "../../app/context.ts";
import {
  ReadAnswer,
  SearchAnswer,
  type WebPage,
  type WebRead,
  type WebReadInput,
  type WebSearch,
  type WebSearchInput,
} from "./web.schema.ts";

// The public web, through Parallel. Prices are its pricing page's, on
// 2026-12-28: docs.parallel.ai/getting-started/pricing
const API_URL = "https://api.parallel.ai";
const SEARCH_USD = 0.001; // a fast search, up to 10 pages
const DEEP_SEARCH_USD = 0.005; // an advanced one
const READ_USD = 0.001; // each page read
const SEARCH_CHARS = 12_000; // of excerpts in all, about 3,000 tokens
const FRESH_SECONDS = 600; // how old a "live" page may be: Parallel's least
const TIMEOUT_MS = 60_000;

// The best pages for what you want to know, each with the parts that matter.
async function search({
  resources,
  input,
}: ServiceInput<WebSearchInput>): Promise<Result<WebSearch>> {
  let mode = "fast";
  let costUsd = SEARCH_USD;
  if (input.isDeep) {
    mode = "advanced";
    costUsd = DEEP_SEARCH_USD;
  }
  let queries = input.queries;
  if (queries.length === 0) {
    queries = [input.objective.slice(0, 200)];
  }
  const settings: Record<string, unknown> = {};
  if (input.sites.length > 0 || input.after !== undefined) {
    const policy: Record<string, unknown> = { after_date: input.after };
    if (input.sites.length > 0) {
      policy.include_domains = input.sites;
    }
    settings.source_policy = policy;
  }
  if (input.isFresh) {
    settings.fetch_policy = { max_age_seconds: FRESH_SECONDS };
  }
  if (input.country !== undefined) {
    settings.location = input.country.toLowerCase();
  }
  const answered = await ask({
    apiKey: resources.parallelKey,
    path: "/v1/search",
    body: {
      objective: input.objective,
      search_queries: queries,
      mode,
      max_chars_total: SEARCH_CHARS,
      client_model: input.modelName ?? undefined,
      session_id: input.sessionId ?? undefined,
      advanced_settings: settings,
    },
  });
  if (!answered.ok) {
    return answered;
  }
  const pages = SearchAnswer.parse(answered.value).results.map(
    (found): WebPage => {
      return {
        url: found.url,
        title: found.title ?? null,
        date: found.publish_date ?? null,
        text: found.excerpts.join("\n"),
      };
    },
  );
  return success({ value: { pages, costUsd } });
}

// Whole pages as Markdown, PDFs and pages drawn by JavaScript too.
async function read({
  resources,
  input,
}: ServiceInput<WebReadInput>): Promise<Result<WebRead>> {
  const answered = await ask({
    apiKey: resources.parallelKey,
    path: "/v1/extract",
    body: {
      urls: input.urls,
      client_model: input.modelName ?? undefined,
      session_id: input.sessionId ?? undefined,
      advanced_settings: { full_content: true },
    },
  });
  if (!answered.ok) {
    return answered;
  }
  const { results, errors } = ReadAnswer.parse(answered.value);
  const pages = results.map((page): WebPage => {
    return {
      url: page.url,
      title: page.title ?? null,
      date: null,
      text: page.full_content ?? (page.excerpts ?? []).join("\n\n"),
    };
  });
  const failed = errors.map((error): WebRead["failed"][number] => {
    return { url: error.url, reason: error.error_type };
  });
  const costUsd = READ_USD * input.urls.length;
  return success({ value: { pages, failed, costUsd } });
}

// One call to Parallel, or what it said was wrong.
type AskInput = {
  apiKey: string | undefined;
  path: string;
  body: Record<string, unknown>;
};
async function ask({ apiKey, path, body }: AskInput): Promise<Result<unknown>> {
  if (!apiKey) {
    return failure({
      category: "unauthorized",
      code: "keyMissing",
      message: "The web needs a PARALLEL_API_KEY in vtx's .env.",
    });
  }
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) {
      return success({ value: await response.json() });
    }
    const said = (await response.text()).slice(0, 500);
    return failure({
      category: "unavailable",
      code: "webFailed",
      message: `Parallel answered ${response.status}: ${said}`,
    });
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    return failure({
      category: "unavailable",
      code: "webFailed",
      message: `Couldn't reach Parallel: ${error.message}`,
    });
  }
}

// Searching and reading the public web.
const web = { search, read };

export { web };
