import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import type { Resources } from "../../app/context.ts";
import { webCli } from "./web.cli.ts";

// Against a pretend Parallel: nothing reaches the network.
const resources: Resources = {
  folder: "/unused",
  bin: "/unused",
  parallelKey: "made-up",
  keys: {
    anthropic: undefined,
    openai: undefined,
    google: undefined,
    xai: undefined,
    together: undefined,
  },
};
let requests: Array<{ url: string; body: unknown }>;
let answer: () => Response;

beforeEach((): void => {
  requests = [];
  vi.stubGlobal(
    "fetch",
    async (url: string, init: { body: string }): Promise<Response> => {
      requests.push({ url, body: JSON.parse(init.body) });
      return answer();
    },
  );
});
afterEach((): void => {
  vi.unstubAllGlobals();
});

function run(...args: Array<string>): ReturnType<typeof webCli> {
  return webCli({
    resources,
    context: { cwd: "/" },
    args,
    modelName: "kimi-k3.1-pro",
    sessionId: "thread-1",
  });
}

describe("vtx web search", () => {
  beforeEach((): void => {
    answer = (): Response => {
      return Response.json({
        results: [
          {
            url: "https://superbia.test/song",
            title: "Song",
            publish_date: "2026-12-01",
            excerpts: ["Tick", "Boom"],
          },
          { url: "https://superbia.test/b", title: null, excerpts: ["B"] },
        ],
      });
    };
  });

  it("asks a fast search, and prints each page", async () => {
    const printed = await run("search", "What song is it", "-q", "song name");
    expect(printed).toEqual({
      ok: true,
      value: {
        name: "web search",
        costUsd: 0.001,
        text: "## Song\nhttps://superbia.test/song\nPublished 2026-12-01\n\nTick\nBoom\n\n## https://superbia.test/b\nhttps://superbia.test/b\n\nB",
      },
    });
    expect(requests).toEqual([
      {
        url: "https://api.parallel.ai/v1/search",
        body: {
          objective: "What song is it",
          search_queries: ["song name"],
          mode: "fast",
          max_chars_total: 12_000,
          client_model: "kimi-k3.1-pro",
          session_id: "thread-1",
          advanced_settings: {},
        },
      },
    ]);
  });

  it("passes every option on, and charges more for --deep", async () => {
    const flags = "--site a.test --site .gov --after 2026-12-01 --country US";
    const args = `${flags} --fresh --deep`.split(" ");
    const printed = await run("search", "Songs", ...args);
    expect(printed).toMatchObject({ ok: true, value: { costUsd: 0.005 } });
    expect(requests[0]?.body).toMatchObject({
      search_queries: ["Songs"],
      mode: "advanced",
      advanced_settings: {
        source_policy: {
          after_date: "2026-12-01",
          include_domains: ["a.test", ".gov"],
        },
        fetch_policy: { max_age_seconds: 600 },
        location: "us",
      },
    });
  });

  it("explains itself when it's used wrong, without asking", async () => {
    for (const args of [
      ["search"],
      ["search", "x", "--after", "soon"],
      ["x"],
    ]) {
      const printed = await run(...args);
      expect(printed).toMatchObject({ ok: false, error: { code: "badUsage" } });
    }
    expect(requests).toEqual([]);
  });

  it("says what Parallel said when it refuses", async () => {
    answer = (): Response => {
      return new Response("bad key", { status: 401 });
    };
    expect(await run("search", "Songs")).toMatchObject({
      ok: false,
      error: { message: "Parallel answered 401: bad key" },
    });
  });
});

describe("vtx web read", () => {
  const long = "a".repeat(30_000);
  beforeEach((): void => {
    answer = (): Response => {
      return Response.json({
        results: [
          {
            url: "https://superbia.test/a",
            title: "A",
            excerpts: [],
            full_content: long,
          },
        ],
        errors: [{ url: "https://superbia.test/b", error_type: "fetch_error" }],
      });
    };
  });

  it("prints a long page's start, and which ones failed", async () => {
    const urls = ["https://superbia.test/a", "https://superbia.test/b"];
    const printed = await run("read", ...urls);
    if (!printed.ok) {
      throw new Error(printed.error.message);
    }
    expect(printed.value.costUsd).toBe(0.002);
    expect(printed.value.text).toContain(
      "[The first 24000 of 30000 characters.",
    );
    expect(printed.value.text).toContain(
      "Couldn't read https://superbia.test/b: fetch_error",
    );
  });

  it("prints all of it with --all", async () => {
    const printed = await run("read", "--all", "https://superbia.test/a");
    if (!printed.ok) {
      throw new Error(printed.error.message);
    }
    expect(printed.value.text).toContain(long);
  });

  it("only reads the web", async () => {
    const printed = await run("read", "file:///etc/hosts");
    expect(printed).toMatchObject({ ok: false, error: { code: "badUsage" } });
    expect(requests).toEqual([]);
  });
});
