// The GitHub sign-in as the page sees it. The access token is kept in memory
// only; the Worker holds the session in HttpOnly cookies.

import { useEffect, useSyncExternalStore } from "react";

import { GitHubError, Token, TokenSource } from "./client";

export type SessionState =
  | { status: "unknown" }
  | { status: "signed-out" }
  | { status: "signed-in" }
  | { status: "unavailable"; message: string };

/** Ask for a new token when the current one expires sooner than this. */
const EARLY_MS = 60_000;

/** Runs a task while no other tab is running one: refresh tokens work once. */
type Lock = <T>(task: () => Promise<T>) => Promise<T>;

const webLock: Lock = (task) =>
  globalThis.navigator?.locks
    ? navigator.locks.request("github-session", task)
    : task();

export function createSession(
  fetcher: typeof fetch = (...args) => fetch(...args),
  lock: Lock = webLock,
  now: () => number = Date.now,
) {
  let current: Token | undefined;
  let pending: Promise<Token> | undefined;
  let state: SessionState = { status: "unknown" };
  const listeners = new Set<() => void>();

  function setState(next: SessionState) {
    if (next.status === state.status) return;
    state = next;
    listeners.forEach((listener) => listener());
  }

  const post = (url: string, body: object) =>
    fetcher(url, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  function unavailable(message: string): never {
    if (state.status !== "signed-in") {
      setState({ status: "unavailable", message });
    }
    throw new GitHubError("network", message);
  }

  async function request(rejected?: Token): Promise<Token> {
    let response: Response;
    try {
      response = await post(
        "/auth/token",
        rejected ? { rejected: rejected.expiresAt } : {},
      );
    } catch {
      return unavailable("Could not reach the sign-in service.");
    }
    if (response.status === 401) {
      current = undefined;
      setState({ status: "signed-out" });
      throw new GitHubError(
        "auth",
        "You are signed out of GitHub. Sign in again from the GitHub menu.",
      );
    }
    const body = await response.json().catch(() => undefined);
    if (!response.ok || typeof body?.token !== "string") {
      return unavailable(
        body?.message ?? "GitHub sign-in is not available right now.",
      );
    }
    current = { token: body.token, expiresAt: body.expiresAt };
    setState({ status: "signed-in" });
    return current;
  }

  /** A usable token. Pass the one GitHub answered 401 to, to get another. */
  async function get(rejected?: Token): Promise<Token> {
    if (rejected) {
      // Someone else may already be replacing it.
      await pending?.catch(() => undefined);
      if (current && current.token !== rejected.token) return current;
    } else if (current && current.expiresAt - now() > EARLY_MS) {
      return current;
    }
    pending ??= lock(() => request(rejected)).finally(() => {
      pending = undefined;
    });
    return pending;
  }

  return {
    get,

    /** Finds out whether there is a session, if not known yet. */
    async check(): Promise<void> {
      await get().catch(() => undefined);
    },

    async signOut(): Promise<void> {
      await lock(async () => {
        const response = await post("/auth/logout", {}).catch(() => undefined);
        if (!response?.ok) {
          throw new GitHubError("network", "Could not sign out. Try again.");
        }
        current = undefined;
        setState({ status: "signed-out" });
      });
    },

    getState: () => state,

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const session = createSession();

/** Used by the GitHub client. */
export const tokens: TokenSource = session;

export function useSession(): SessionState {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  useEffect(() => {
    session.check();
  }, []);
  return state;
}
