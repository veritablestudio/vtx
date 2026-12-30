import { z } from "zod";

// Who is asking, so Parallel can fit its answers to the model that reads them
// and see which calls belong together. Null when it's you, by hand.
const Reader = {
  modelName: z.string().nullable(),
  sessionId: z.string().nullable(),
};

const WebSearchInput = z.object({
  ...Reader,
  objective: z.string().min(1).max(5000), // what you want to know, in words
  queries: z.array(z.string().min(1).max(200)).max(5), // short keyword searches
  sites: z.array(z.string().min(1)), // only these: nodejs.org, .gov
  after: z.iso.date().optional(), // published since: 2026-12-01
  country: z.string().length(2).optional(), // results for one: us, in
  isFresh: z.boolean(), // read live, for prices, news and scores
  isDeep: z.boolean(), // a better search, at five times the price
});
type WebSearchInput = z.infer<typeof WebSearchInput>;

const WebReadInput = z.object({
  ...Reader,
  urls: z
    .array(z.url({ protocol: /^https?$/ }))
    .min(1)
    .max(10),
});
type WebReadInput = z.infer<typeof WebReadInput>;

// What Parallel answers, the parts we use.
const SearchAnswer = z.object({
  results: z.array(
    z.object({
      url: z.string(),
      title: z.string().nullish(),
      publish_date: z.string().nullish(),
      excerpts: z.array(z.string()),
    }),
  ),
});
const ReadAnswer = z.object({
  results: z.array(
    z.object({
      url: z.string(),
      title: z.string().nullish(),
      excerpts: z.array(z.string()).nullish(),
      full_content: z.string().nullish(),
    }),
  ),
  errors: z.array(z.object({ url: z.string(), error_type: z.string() })),
});

// A page, or the parts of it that answer a search.
type WebPage = {
  url: string;
  title: string | null;
  date: string | null;
  text: string;
};
type WebSearch = { pages: Array<WebPage>; costUsd: number };
type WebRead = {
  pages: Array<WebPage>;
  failed: Array<{ url: string; reason: string }>;
  costUsd: number;
};

export {
  ReadAnswer,
  SearchAnswer,
  WebReadInput,
  WebSearchInput,
  type WebPage,
  type WebRead,
  type WebSearch,
};
