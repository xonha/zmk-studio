import { afterEach, describe, expect, it, vi } from "vitest";

import { createAccount } from "./account";
import { createSession } from "./auth";
import { createRequester, GitHubError } from "./client";
import { disconnect, isEnabled, loadConfig } from "./settings";

const NOW = 1_000_000;
const HOUR = 3600_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const issued = (token: string, expiresIn = HOUR) =>
  json({ token, expiresAt: NOW + expiresIn });

function mock(
  answer: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  return vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url, init) => answer(url, init),
  );
}

/** A session whose token endpoint hands out token1, token2, ... */
function setup(api: (token: string) => Response = () => json({})) {
  let issuedCount = 0;
  const fetcher = mock((url, init) => {
    if (url === "/auth/token") return issued(`token${++issuedCount}`);
    return api(new Headers(init.headers).get("authorization")!.slice(7));
  });
  const session = createSession(
    fetcher as unknown as typeof fetch,
    (task) => task(),
    () => NOW,
  );
  const request = createRequester(session, fetcher as unknown as typeof fetch);
  const tokenCalls = () =>
    fetcher.mock.calls.filter(([url]) => url === "/auth/token");
  return { fetcher, session, request, tokenCalls };
}

describe("session", () => {
  it("keeps the token until it is about to expire", async () => {
    let time = NOW;
    const fetcher = mock(() => issued("t"));
    const session = createSession(
      fetcher as unknown as typeof fetch,
      (task) => task(),
      () => time,
    );
    await session.get();
    await session.get();
    expect(fetcher).toHaveBeenCalledTimes(1);
    time = NOW + HOUR - 1000;
    await session.get();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("asks once for concurrent requests", async () => {
    const { request, tokenCalls } = setup();
    await Promise.all([request("/a", "a"), request("/b", "b")]);
    expect(tokenCalls()).toHaveLength(1);
  });

  it("retries once on 401 with a fresh token", async () => {
    const { request, tokenCalls, fetcher } = setup((token) =>
      token === "token1" ? json({}, 401) : json({ ok: true }),
    );
    await expect((await request("/a", "a")).json()).resolves.toEqual({
      ok: true,
    });
    expect(tokenCalls()).toHaveLength(2);
    expect(JSON.parse(tokenCalls()[1][1].body as string)).toEqual({
      rejected: NOW + HOUR,
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("refreshes once when several requests get 401", async () => {
    const { request, tokenCalls, session } = setup((token) =>
      token === "token1" ? json({}, 401) : json({}),
    );
    await session.get();
    await Promise.all(["/a", "/b", "/c"].map((url) => request(url, url)));
    expect(tokenCalls()).toHaveLength(2);
  });

  it("gives up after the second 401", async () => {
    const { request, fetcher } = setup(() => json({}, 401));
    await expect(request("/a", "a")).rejects.toMatchObject({ kind: "auth" });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("sends the token to api.github.com only", async () => {
    const { request, fetcher } = setup((token) =>
      token === "token1" ? json({}, 401) : json({}),
    );
    await request("/user", "your account");
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).not.toContain("token1");
      const authorization = new Headers(init.headers).get("authorization");
      if (url.startsWith("/auth/")) {
        expect(authorization).toBeNull();
        expect(init.body).not.toContain("token1");
      } else {
        expect(new URL(url).origin).toBe("https://api.github.com");
        expect(authorization).toMatch(/^Bearer token/);
      }
    }
  });

  it.each([
    [401, { message: "Signed out." }, "signed-out"],
    [503, { message: "not set up" }, "unavailable"],
    [502, "<html>", "unavailable"],
  ])("reports %i", async (status, body, expected) => {
    const session = createSession(
      mock(() => json(body, status)) as unknown as typeof fetch,
      (task) => task(),
    );
    await expect(session.get()).rejects.toBeInstanceOf(GitHubError);
    expect(session.getState().status).toBe(expected);
  });

  it("forgets the token on sign-out", async () => {
    const { session, tokenCalls, fetcher } = setup();
    await session.get();
    fetcher.mockImplementationOnce(async () => json({ revoked: true }));
    await session.signOut();
    expect(session.getState().status).toBe("signed-out");
    await session.get();
    expect(tokenCalls()).toHaveLength(2);
  });
});

describe("account", () => {
  const auth = { get: async () => ({ token: "t", expiresAt: 0 }) };

  it("reads every page of installations and repositories", async () => {
    const many = (n: number, from: number) =>
      Array.from({ length: n }, (_, i) => ({
        full_name: `o/repo${String(from + i).padStart(3, "0")}`,
        default_branch: "main",
      }));
    const fetcher = mock((url) => {
      const { pathname, searchParams } = new URL(url);
      const page = Number(searchParams.get("page"));
      if (pathname === "/user/installations") {
        return json({ installations: page === 1 ? [{ id: 7 }] : [] });
      }
      expect(pathname).toBe("/user/installations/7/repositories");
      return json({
        repositories: page === 1 ? many(100, 0) : many(3, 100),
      });
    });
    const account = createAccount(auth, fetcher as unknown as typeof fetch);
    const repositories = await account.repositories();
    expect(repositories).toHaveLength(103);
    expect(repositories[102]).toEqual({
      fullName: "o/repo102",
      defaultBranch: "main",
    });
  });

  it("lists keymaps and workflows", async () => {
    const fetcher = mock((url) =>
      url.includes("/git/trees/")
        ? json({
            tree: [
              { type: "blob", path: "config/a.keymap" },
              { type: "tree", path: "x.keymap" },
              { type: "blob", path: "README.md" },
            ],
          })
        : json({
            workflows: [
              { path: ".github/workflows/build.yml" },
              { path: "dynamic/pages/build" },
            ],
          }),
    );
    const account = createAccount(auth, fetcher as unknown as typeof fetch);
    expect(await account.keymaps("o/r", "main")).toEqual(["config/a.keymap"]);
    expect(await account.workflows("o/r")).toEqual(["build.yml"]);
  });
});

describe("stored settings", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  afterEach(() => store.clear());

  const saved = {
    repo: "o/r",
    branch: "main",
    path: "config/a.keymap",
    workflow: "build.yml",
  };

  it("deletes the token an earlier version stored", () => {
    store.set(
      "githubSync",
      JSON.stringify({ ...saved, token: "github_pat_x" }),
    );
    store.set("githubSyncConfirmed", '["o/r@main:config/a.keymap"]');
    expect(loadConfig()).toEqual(saved);
    expect([...store.values()].join()).not.toContain("github_pat_x");
    expect(store.get("githubSyncConfirmed")).toContain("o/r@main");
    // The next save asks to sign in instead of silently skipping GitHub.
    expect(isEnabled()).toBe(true);
  });

  it("stops syncing and forgets approvals on sign-out", () => {
    store.set("githubSync", JSON.stringify(saved));
    store.set("githubSyncEnabled", "1");
    store.set("githubSyncConfirmed", "[]");
    disconnect();
    expect(isEnabled()).toBe(false);
    expect(store.has("githubSyncConfirmed")).toBe(false);
    expect(loadConfig()).toEqual(saved);
  });
});
