import { describe, expect, it, vi } from "vitest";

import { createGitHubClient, GitHubConfig, GitHubError } from "./client";
import type { KeyboardState } from "./keymapSync";
import { syncToGitHub } from "./sync";
import { diffLines } from "./diff";

const config: GitHubConfig = {
  repo: "someone/zmk-config",
  branch: "main",
  path: "config/board.keymap",
  workflow: "build.yml",
};
const TOKEN = "ghu_SECRET123";
const auth = { get: async () => ({ token: TOKEN, expiresAt: 0 }) };

const source = `/ { keymap { compatible = "zmk,keymap"; base { display-name = "Gáme"; bindings = <&kp A>; }; }; };\n`;

const keyboard = (param1: number): KeyboardState => ({
  behaviors: { 1: "Key Press" },
  physicalLayouts: {
    activeLayoutIndex: 0,
    layouts: [{ name: "Default", keys: [] }],
  },
  layers: [
    { id: 0, name: "Gáme", bindings: [{ behaviorId: 1, param1, param2: 0 }] },
  ],
});
const A = 0x070004;
const B = 0x070005;

const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const file = (text: string, sha = "sha1") =>
  json({
    type: "file",
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
    sha,
  });
const committed = () => json({ commit: { html_url: "https://x/commit" } });

function mockClient(...responses: (Response | Error)[]) {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => {
      const next = responses.shift();
      if (!next) throw new Error("unexpected request");
      if (next instanceof Error) throw next;
      return next;
    },
  );
  const client = createGitHubClient(
    config,
    auth,
    fetcher as unknown as typeof fetch,
  );
  return { client, fetcher };
}

async function failure(promise: Promise<unknown>): Promise<GitHubError> {
  const error = await promise.then(
    () => undefined,
    (e) => e,
  );
  expect(error).toBeInstanceOf(GitHubError);
  expect(`${error.message} ${error.stack}`).not.toContain("SECRET123");
  return error;
}

describe("syncToGitHub", () => {
  it("commits the change with the blob sha", async () => {
    const { client, fetcher } = mockClient(file(source), committed());
    const outcome = await syncToGitHub(client, keyboard(B), { confirm: false });
    expect(outcome).toEqual({
      status: "committed",
      message: "update keymap: Gáme",
      url: "https://x/commit",
    });

    const [url, init] = fetcher.mock.calls[1];
    expect(init.method).toBe("PUT");
    const body = JSON.parse(init.body as string);
    expect(body.sha).toBe("sha1");
    expect(body.branch).toBe("main");
    expect(Buffer.from(body.content, "base64").toString()).toBe(
      source.replace("&kp A", "&kp B"),
    );
    for (const [url, init] of fetcher.mock.calls) {
      expect(new URL(url).origin).toBe("https://api.github.com");
      expect(url).not.toContain("SECRET123");
      expect(init.cache).toBe("no-store");
      expect(new Headers(init.headers).get("authorization")).toBe(
        "Bearer ghu_SECRET123",
      );
    }
    expect(url).toBe(
      "https://api.github.com/repos/someone/zmk-config/contents/config/board.keymap",
    );
  });

  it("does not commit when nothing differs", async () => {
    const { client, fetcher } = mockClient(file(source));
    await expect(
      syncToGitHub(client, keyboard(A), { confirm: false }),
    ).resolves.toEqual({ status: "noop" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("waits for approval, then commits", async () => {
    const first = mockClient(file(source));
    const outcome = await syncToGitHub(first.client, keyboard(B), {
      confirm: true,
    });
    if (outcome.status !== "confirm") throw new Error(outcome.status);
    expect(first.fetcher).toHaveBeenCalledTimes(1);

    const second = mockClient(file(source), committed());
    await expect(
      syncToGitHub(second.client, keyboard(B), {
        confirm: true,
        approved: outcome.proposal,
      }),
    ).resolves.toMatchObject({ status: "committed" });
  });

  it.each([409, 422])("re-reads and recomputes on %i", async (status) => {
    const newer = `// edited elsewhere\n${source}`;
    const { client, fetcher } = mockClient(
      file(source),
      json({ message: "sha does not match" }, status),
      file(newer, "sha2"),
      committed(),
    );
    await syncToGitHub(client, keyboard(B), { confirm: false });
    const body = JSON.parse(fetcher.mock.calls[3][1].body as string);
    expect(body.sha).toBe("sha2");
    expect(Buffer.from(body.content, "base64").toString()).toBe(
      newer.replace("&kp A", "&kp B"),
    );
  });

  it("shows a change recomputed after a conflict again", async () => {
    const approved = {
      before: source,
      after: source.replace("&kp A", "&kp B"),
      sha: "sha1",
      message: "",
    };
    const { client } = mockClient(
      file(source),
      json({}, 409),
      file(`// new\n${source}`, "sha2"),
    );
    await expect(
      syncToGitHub(client, keyboard(B), { confirm: true, approved }),
    ).resolves.toMatchObject({ status: "confirm" });
  });

  it("gives up after repeated conflicts", async () => {
    const { client } = mockClient(
      file(source),
      json({}, 409),
      file(source),
      json({}, 409),
      file(source),
      json({}, 409),
    );
    const error = await failure(
      syncToGitHub(client, keyboard(B), { confirm: false }),
    );
    expect(error.kind).toBe("conflict");
  });

  it.each([
    [401, "auth"],
    [403, "forbidden"],
    [404, "not-found"],
  ])("reports %i", async (status, kind) => {
    const answer = () => json({ message: `bad ${TOKEN}` }, status);
    // A 401 is tried a second time.
    const { client } = mockClient(answer(), answer());
    const error = await failure(
      syncToGitHub(client, keyboard(B), { confirm: false }),
    );
    expect(error.kind).toBe(kind);
    expect(error.message).toContain(String(status));
  });

  it("reports rate limiting and hides the token in GitHub's text", async () => {
    const limited = mockClient(json({}, 403, { "x-ratelimit-remaining": "0" }));
    expect((await failure(limited.client.getFile())).message).toContain(
      "rate limiting",
    );
    const other = mockClient(json({ message: `oops ${TOKEN}` }, 500));
    expect((await failure(other.client.getFile())).message).toContain(
      "oops ***",
    );
  });

  it("reports a network failure", async () => {
    const { client } = mockClient(new TypeError(`Failed: Bearer ${TOKEN}`));
    const error = await failure(
      syncToGitHub(client, keyboard(B), { confirm: false }),
    );
    expect(error.kind).toBe("network");
  });
});

describe("client", () => {
  it("dispatches the workflow on the branch", async () => {
    const { client, fetcher } = mockClient(new Response(null, { status: 204 }));
    await client.dispatchWorkflow();
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(
      "https://api.github.com/repos/someone/zmk-config/actions/workflows/build.yml/dispatches",
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ ref: "main" });
  });

  it("verifies with reads only", async () => {
    const { client, fetcher } = mockClient(json({}), file(source), json({}));
    await client.verify();
    expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual([
      "GET",
      "GET",
      "GET",
    ]);
  });

  it.each([
    { repo: "someone/.." },
    { repo: "a/b/c" },
    { path: "../../x.keymap" },
    { path: "config/board.conf" },
    { workflow: "a/b.yml" },
  ])("rejects %o without a request", (override) => {
    expect(() => createGitHubClient({ ...config, ...override }, auth)).toThrow(
      GitHubError,
    );
  });
});

describe("diffLines", () => {
  it("marks changes and collapses the rest", () => {
    const before = "1\n2\n3\n4\n5\n6\n7\n8\n9";
    const lines = diffLines(before, before.replace("5", "x"), 1);
    expect(lines.map((l) => `${l.type}:${l.text}`)).toEqual([
      "gap:",
      "same:4",
      "remove:5",
      "add:x",
      "same:6",
      "gap:",
    ]);
  });
});
