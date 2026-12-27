import { afterEach, describe, expect, it, vi } from "vitest";

import worker, { Env, handle } from "./index";

const env: Env = {
  GITHUB_CLIENT_ID: "client-id",
  APP_ORIGIN: "https://app.example",
  GITHUB_CLIENT_SECRET: "fake-client-secret",
};
const NOW = 1_000_000_000_000;
const HOUR = 3600_000;

const github = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status });
const issued = (n = 1) =>
  github({
    access_token: `fake_access_${n}`,
    expires_in: 8 * 3600,
    refresh_token: `fake_refresh_${n}`,
    refresh_token_expires_in: 1000,
  });

interface Call {
  method?: string;
  cookie?: Record<string, string>;
  origin?: string | null;
  body?: object;
}

async function call(
  path: string,
  options: Call = {},
  responses: (Response | Error)[] = [],
  config: Env = env,
) {
  const post = /token|logout/.test(path);
  const { method = post ? "POST" : "GET", cookie = {}, body } = options;
  const origin =
    options.origin === undefined
      ? post
        ? env.APP_ORIGIN
        : null
      : options.origin;
  const headers = new Headers({
    Cookie: Object.entries(cookie)
      .map(([k, v]) => `${k}=${v}`)
      .join("; "),
  });
  if (origin) headers.set("Origin", origin);
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => {
      const next = responses.shift();
      if (!next) throw new Error("unexpected request");
      if (next instanceof Error) throw next;
      return next;
    },
  );
  const response = await handle(
    new Request(`https://app.example${path}`, {
      method,
      headers,
      body: body && JSON.stringify(body),
    }),
    config,
    fetcher as unknown as typeof fetch,
    () => NOW,
  );
  const text = await response.text();
  const cookies = Object.fromEntries(
    response.headers.getSetCookie().map((line) => {
      const [pair, ...attributes] = line.split("; ");
      const [name, value] = pair.split("=");
      return [name, { value, attributes }];
    }),
  );

  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.has("Access-Control-Allow-Origin")).toBe(false);
  const visible = `${text} ${response.headers.get("Location")}`;
  expect(visible).not.toContain("fake-client-secret");
  expect(visible).not.toContain("fake_refresh");
  if (!path.startsWith("/auth/token")) {
    expect(visible).not.toContain("fake_access");
  }
  return { response, status: response.status, text, cookies, fetcher };
}

const session = (expiresIn: number) => ({
  "__Host-gh_access": `${NOW + expiresIn}.fake_access_0`,
  "__Host-gh_refresh": "fake_refresh_0",
});
const cleared = ["__Host-gh_access", "__Host-gh_refresh"];
const expectCleared = (cookies: Awaited<ReturnType<typeof call>>["cookies"]) =>
  cleared.forEach((name) => {
    expect(cookies[name].value).toBe("");
    expect(cookies[name].attributes).toContain("Max-Age=0");
  });
const form = (init: RequestInit) =>
  Object.fromEntries(init.body as URLSearchParams);

const logged = ["log", "info", "warn", "error", "debug"] as const;
const spies = logged.map((level) => vi.spyOn(console, level));
afterEach(() => {
  spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
});

describe("GET /auth/login", () => {
  it("redirects to GitHub with state and PKCE", async () => {
    const { status, response, cookies } = await call("/auth/login");
    expect(status).toBe(302);
    const url = new URL(response.headers.get("Location")!);
    expect(url.origin + url.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    const [state, verifier] = cookies["__Host-gh_login"].value.split(".");
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier),
    );
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "client-id",
      redirect_uri: "https://app.example/auth/callback",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    expect(state.length).toBeGreaterThanOrEqual(43);
    expect(cookies["__Host-gh_login"].attributes).toEqual([
      "Path=/",
      "HttpOnly",
      "Secure",
      "SameSite=Lax",
      "Max-Age=600",
    ]);
  });
});

describe("GET /auth/callback", () => {
  const cookie = { "__Host-gh_login": "st4te.verifier" };

  it("exchanges the code, sets the cookies and goes to /", async () => {
    const { response, cookies, fetcher } = await call(
      "/auth/callback?code=c0de&state=st4te&next=https://evil.example",
      { cookie },
      [issued()],
    );
    expect(response.headers.get("Location")).toBe("/");
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://github.com/login/oauth/access_token");
    expect(form(init)).toEqual({
      client_id: "client-id",
      client_secret: "fake-client-secret",
      code: "c0de",
      redirect_uri: "https://app.example/auth/callback",
      code_verifier: "verifier",
    });
    const strict = ["Path=/", "HttpOnly", "Secure", "SameSite=Strict"];
    expect(cookies["__Host-gh_access"]).toEqual({
      value: `${NOW + 8 * HOUR}.fake_access_1`,
      attributes: [...strict, `Max-Age=${8 * 3600}`],
    });
    expect(cookies["__Host-gh_refresh"]).toEqual({
      value: "fake_refresh_1",
      attributes: [...strict, "Max-Age=1000"],
    });
    expect(cookies["__Host-gh_login"].value).toBe("");
  });

  it.each([
    ["a different state", "?code=c&state=other", cookie],
    ["no login cookie", "?code=c&state=st4te", {}],
  ])("refuses %s without exchanging", async (_, query, sent) => {
    const { status, fetcher, cookies } = await call(`/auth/callback${query}`, {
      cookie: sent,
    });
    expect(status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
    expect(cookies["__Host-gh_access"]).toBeUndefined();
  });

  it("restarts once after an installation, dropping the code", async () => {
    const query = "?code=c&installation_id=1&setup_action=install";
    const first = await call(`/auth/callback${query}`, { cookie });
    expect(first.response.headers.get("Location")).toBe("/auth/login");
    expect(first.fetcher).not.toHaveBeenCalled();
    expect(first.cookies["__Host-gh_restart"].value).toBe("1");

    const second = await call(`/auth/callback${query}`, {
      cookie: { "__Host-gh_restart": "1" },
    });
    expect(second.status).toBe(400);
    expect(second.response.headers.has("Location")).toBe(false);
    expect(second.fetcher).not.toHaveBeenCalled();
  });

  it("reports a denied authorization", async () => {
    const { status, text, fetcher } = await call(
      "/auth/callback?error=access_denied&error_description=<x>&state=st4te",
      { cookie },
    );
    expect(status).toBe(403);
    expect(text).toContain("cancelled");
    expect(text).not.toContain("<x>");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["an error", github({ error: "bad_verification_code" })],
    ["a 500", github({}, 500)],
    ["a network failure", new TypeError("fake-client-secret")],
  ])("reports %s from the exchange", async (_, answer) => {
    const { status, cookies } = await call(
      "/auth/callback?code=c&state=st4te",
      { cookie },
      [answer],
    );
    expect(status).toBe(502);
    expect(cookies["__Host-gh_access"]).toBeUndefined();
  });
});

describe("POST /auth/token", () => {
  it("returns a fresh enough token without refreshing", async () => {
    const { text, fetcher, cookies } = await call("/auth/token", {
      cookie: session(HOUR),
    });
    expect(JSON.parse(text)).toEqual({
      token: "fake_access_0",
      expiresAt: NOW + HOUR,
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(cookies).toEqual({});
  });

  it.each([
    ["it is about to expire", session(60_000), {}],
    ["GitHub rejected it", session(HOUR), { rejected: NOW + HOUR }],
    ["only the refresh token is left", { "__Host-gh_refresh": "r" }, {}],
  ])("refreshes and rotates when %s", async (_, cookie, body) => {
    const { text, cookies, fetcher } = await call(
      "/auth/token",
      { cookie, body },
      [issued(2)],
    );
    expect(JSON.parse(text).token).toBe("fake_access_2");
    expect(cookies["__Host-gh_refresh"].value).toBe("fake_refresh_2");
    expect(form(fetcher.mock.calls[0][1]).grant_type).toBe("refresh_token");
  });

  it("does not refresh again for an already replaced token", async () => {
    const { fetcher } = await call("/auth/token", {
      cookie: session(HOUR),
      body: { rejected: NOW + 1 },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("clears the session when the refresh is rejected", async () => {
    const { status, cookies } = await call(
      "/auth/token",
      { cookie: session(1000) },
      [github({ error: "bad_refresh_token" })],
    );
    expect(status).toBe(401);
    expectCleared(cookies);
  });

  it("is signed out without cookies", async () => {
    expect((await call("/auth/token")).status).toBe(401);
  });

  it.each([
    ["a network failure", new TypeError("offline")],
    ["a 503", github({}, 503)],
    ["a server misconfiguration", github({ error: "incorrect_client_secret" })],
  ])("keeps the session on %s", async (_, answer) => {
    const { status, cookies } = await call(
      "/auth/token",
      { cookie: session(-1) },
      [answer],
    );
    expect(status).toBe(502);
    expect(cookies).toEqual({});
  });
});

describe("POST /auth/logout", () => {
  it("revokes the token and clears the cookies", async () => {
    const { text, cookies, fetcher } = await call(
      "/auth/logout",
      { cookie: session(HOUR) },
      [new Response(null, { status: 204 })],
    );
    expect(JSON.parse(text)).toEqual({ revoked: true });
    expectCleared(cookies);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://api.github.com/applications/client-id/token");
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(init.body as string)).toEqual({
      access_token: "fake_access_0",
    });
  });

  it.each([
    ["answers 422", github({}, 422)],
    ["is unreachable", new TypeError("offline")],
  ])("clears the cookies when GitHub %s", async (_, answer) => {
    const { text, cookies } = await call(
      "/auth/logout",
      { cookie: session(HOUR) },
      [answer],
    );
    expect(JSON.parse(text)).toEqual({ revoked: false });
    expectCleared(cookies);
  });
});

describe("requests", () => {
  it.each(["/auth/token", "/auth/logout"])(
    "%s needs our Origin",
    async (path) => {
      for (const origin of [null, "https://evil.example", "null"]) {
        const { status, fetcher, cookies } = await call(path, {
          origin,
          cookie: session(-1),
        });
        expect(status).toBe(403);
        expect(fetcher).not.toHaveBeenCalled();
        expect(cookies).toEqual({});
      }
    },
  );

  it.each([
    ["/auth/login", "POST"],
    ["/auth/callback", "POST"],
    ["/auth/token", "GET"],
    ["/auth/logout", "OPTIONS"],
  ])("rejects %s with %s", async (path, method) => {
    expect((await call(path, { method })).status).toBe(405);
  });

  it("does not know other paths", async () => {
    expect((await call("/auth/other")).status).toBe(404);
  });

  it.each(["/auth/login", "/auth/callback?code=c&state=s", "/auth/token"])(
    "%s says when the secret is missing",
    async (path) => {
      const { status, text } = await call(path, {}, [], {
        ...env,
        GITHUB_CLIENT_SECRET: undefined,
      });
      expect(status).toBe(503);
      expect(text).toContain("GITHUB_CLIENT_SECRET is not set");
    },
  );

  it("is exposed as the Worker's fetch handler", async () => {
    const response = await worker.fetch(
      new Request("https://app.example/auth/nothing"),
      env,
    );
    expect(response.status).toBe(404);
  });
});
