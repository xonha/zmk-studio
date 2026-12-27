// Signs the editor in with a GitHub App. It keeps nothing: the tokens live in
// HttpOnly cookies, and only the short-lived access token is handed to the page.
// Nothing here logs, and no token, code or secret goes into a URL or an error.

export interface Env {
  GITHUB_CLIENT_ID: string;
  /** Where the app is served, e.g. https://zmk.plu.nz */
  APP_ORIGIN: string;
  GITHUB_CLIENT_SECRET?: string;
}

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const API_URL = "https://api.github.com";

/** Refresh an access token that expires sooner than this. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

// Lax: it has to come back with GitHub's redirect.
const LOGIN = { name: "__Host-gh_login", sameSite: "Lax" };
/** Set while restarting a sign-in, so that it can happen only once. */
const RESTART = { name: "__Host-gh_restart", sameSite: "Lax" };
const ACCESS = { name: "__Host-gh_access", sameSite: "Strict" };
const REFRESH = { name: "__Host-gh_refresh", sameSite: "Strict" };

type Cookie = typeof LOGIN;

interface Tokens {
  access: string;
  expiresAt: number;
  refresh: string;
  refreshMaxAge: number;
}

interface Context {
  env: Required<Env>;
  fetcher: typeof fetch;
  now: () => number;
}

const setCookie = (cookie: Cookie, value: string, maxAge: number) =>
  `${cookie.name}=${value}; Path=/; HttpOnly; Secure; SameSite=${cookie.sameSite}; Max-Age=${maxAge}`;

const clearCookie = (cookie: Cookie) => setCookie(cookie, "", 0);

const clearSession = () => [clearCookie(ACCESS), clearCookie(REFRESH)];

function readCookie(request: Request, cookie: Cookie): string | undefined {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === cookie.name) return value.join("=") || undefined;
  }
  return undefined;
}

function respond(
  status: number,
  body: BodyInit | null,
  headers: Record<string, string> = {},
  cookies: string[] = [],
) {
  const all = new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  cookies.forEach((cookie) => all.append("Set-Cookie", cookie));
  return new Response(body, { status, headers: all });
}

const json = (status: number, body: object, cookies?: string[]) =>
  respond(
    status,
    JSON.stringify(body),
    { "Content-Type": "application/json" },
    cookies,
  );

const redirect = (location: string, cookies?: string[]) =>
  respond(302, null, { Location: location }, cookies);

/** For failures in a top-level navigation. `message` is always a constant. */
const page = (status: number, message: string, cookies?: string[]) =>
  respond(
    status,
    `<!doctype html><meta charset="utf-8"><title>GitHub sign-in</title><p>${message}</p><p><a href="/">Back to the editor</a></p>`,
    {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    },
    cookies,
  );

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

const redirectUri = (env: Env) => `${env.APP_ORIGIN}/auth/callback`;

async function login({ env }: Context) {
  const state = random();
  const verifier = random();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: redirectUri(env),
    state,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: "S256",
  }).toString();
  return redirect(url.toString(), [
    setCookie(LOGIN, `${state}.${verifier}`, 600),
  ]);
}

/**
 * Asks GitHub for tokens. "rejected" means the grant is no good any more;
 * "unavailable" that it may still work later.
 */
async function requestTokens(
  { env, fetcher, now }: Context,
  grant: Record<string, string>,
): Promise<Tokens | "rejected" | "unavailable"> {
  try {
    const response = await fetcher(TOKEN_URL, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        ...grant,
      }),
    });
    if (response.status >= 500) return "unavailable";
    const body = (await response.json()) as Record<string, unknown>;
    if (
      body.error === "bad_refresh_token" ||
      body.error === "invalid_grant" ||
      body.error === "bad_verification_code"
    ) {
      return "rejected";
    }
    const { access_token, expires_in, refresh_token } = body;
    const refreshMaxAge = body.refresh_token_expires_in;
    const isToken = (value: unknown): value is string =>
      typeof value === "string" && /^[\w-]+$/.test(value);
    if (
      !response.ok ||
      !isToken(access_token) ||
      !isToken(refresh_token) ||
      typeof expires_in !== "number" ||
      typeof refreshMaxAge !== "number"
    ) {
      return "unavailable";
    }
    return {
      access: access_token,
      expiresAt: now() + expires_in * 1000,
      refresh: refresh_token,
      refreshMaxAge,
    };
  } catch {
    return "unavailable";
  }
}

const sessionCookies = (tokens: Tokens, now: number) => [
  setCookie(
    ACCESS,
    `${tokens.expiresAt}.${tokens.access}`,
    Math.floor((tokens.expiresAt - now) / 1000),
  ),
  setCookie(REFRESH, tokens.refresh, tokens.refreshMaxAge),
];

async function callback(context: Context, request: Request) {
  const query = new URL(request.url).searchParams;
  const state = query.get("state");

  // GitHub comes here after an installation too, without our state. Its code
  // is not one we asked for, so it is dropped and a sign-in of our own starts.
  if (!state) {
    if (readCookie(request, RESTART)) {
      return page(400, "GitHub sign-in did not complete. Try again.", [
        clearCookie(RESTART),
      ]);
    }
    return redirect("/auth/login", [setCookie(RESTART, "1", 60)]);
  }

  const [expected, verifier] = (readCookie(request, LOGIN) ?? "").split(".");
  if (!expected || !verifier || state !== expected) {
    return page(
      400,
      "This sign-in expired or was not started here. Try again from the editor.",
    );
  }
  const done = [clearCookie(LOGIN), clearCookie(RESTART)];
  if (query.has("error")) {
    return page(403, "GitHub sign-in was cancelled.", done);
  }
  const code = query.get("code");
  if (!code) return page(400, "GitHub sign-in did not complete.", done);

  const tokens = await requestTokens(context, {
    code,
    redirect_uri: redirectUri(context.env),
    code_verifier: verifier,
  });
  if (typeof tokens === "string") {
    return page(502, "GitHub did not accept the sign-in. Try again.", done);
  }
  return redirect("/", [...done, ...sessionCookies(tokens, context.now())]);
}

function readAccess(request: Request) {
  const value = readCookie(request, ACCESS);
  const [expiresAt, access] = value?.split(".") ?? [];
  return access ? { access, expiresAt: Number(expiresAt) } : undefined;
}

async function token(context: Context, request: Request) {
  // The expiry of a token GitHub answered 401 to, if that is why we are asked.
  const body = (await request.json().catch(() => undefined)) as
    | { rejected?: unknown }
    | undefined;
  const current = readAccess(request);
  const usable =
    current && current.expiresAt !== body?.rejected ? current : undefined;
  const answer = (t: { access: string; expiresAt: number }, set?: string[]) =>
    json(200, { token: t.access, expiresAt: t.expiresAt }, set);

  if (usable && usable.expiresAt - context.now() > REFRESH_MARGIN_MS) {
    return answer(usable);
  }

  const refresh = readCookie(request, REFRESH);
  const tokens = refresh
    ? await requestTokens(context, {
        grant_type: "refresh_token",
        refresh_token: refresh,
      })
    : "rejected";
  if (tokens === "rejected") {
    // Without a refresh token a still valid access token is all there is.
    if (!refresh && usable && usable.expiresAt > context.now()) {
      return answer(usable);
    }
    return json(401, { message: "Signed out." }, clearSession());
  }
  if (tokens === "unavailable") {
    if (usable && usable.expiresAt > context.now()) return answer(usable);
    return json(502, {
      message: "GitHub could not renew the sign-in. Try again in a moment.",
    });
  }
  return answer(tokens, sessionCookies(tokens, context.now()));
}

/** Best effort: the cookies are cleared whatever happens here. */
async function revoke(context: Context, request: Request) {
  const { env, fetcher } = context;
  let access = readAccess(request)?.access;
  const refresh = readCookie(request, REFRESH);
  if (!access && refresh) {
    // Rotating also spends the refresh token.
    const tokens = await requestTokens(context, {
      grant_type: "refresh_token",
      refresh_token: refresh,
    });
    if (typeof tokens !== "string") access = tokens.access;
  }
  if (!access) return false;
  try {
    const response = await fetcher(
      `${API_URL}/applications/${env.GITHUB_CLIENT_ID}/token`,
      {
        method: "DELETE",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
          "User-Agent": "plunz-keymap-editor",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({ access_token: access }),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}

const ROUTES: Record<string, "GET" | "POST"> = {
  "/auth/login": "GET",
  "/auth/callback": "GET",
  "/auth/token": "POST",
  "/auth/logout": "POST",
};

export async function handle(
  request: Request,
  env: Env,
  fetcher: typeof fetch = (...args) => fetch(...args),
  now: () => number = Date.now,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  const method = ROUTES[pathname];
  if (!method) return respond(404, "Not found");
  if (request.method !== method) {
    return respond(405, "Method not allowed", { Allow: method });
  }
  if (method === "POST" && request.headers.get("Origin") !== env.APP_ORIGIN) {
    return json(403, { message: "Wrong origin." });
  }

  const missing = (
    ["GITHUB_CLIENT_ID", "APP_ORIGIN", "GITHUB_CLIENT_SECRET"] as const
  ).filter((name) => !env[name]);
  if (missing.length) {
    const message = `GitHub sign-in is not set up on this server: ${missing.join(", ")} is not set.`;
    if (pathname === "/auth/logout") {
      return json(200, { revoked: false }, clearSession());
    }
    return method === "GET" ? page(503, message) : json(503, { message });
  }

  const context = { env: env as Required<Env>, fetcher, now };
  switch (pathname) {
    case "/auth/login":
      return login(context);
    case "/auth/callback":
      return callback(context, request);
    case "/auth/token":
      return token(context, request);
    default:
      return json(
        200,
        { revoked: await revoke(context, request) },
        clearSession(),
      );
  }
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
};
