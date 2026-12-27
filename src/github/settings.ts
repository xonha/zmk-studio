// What this browser remembers about the GitHub connection.

import { useSyncExternalStore } from "react";

import type { GitHubConfig } from "./client";

const CONFIG_KEY = "githubSync";
const CONFIRMED_KEY = "githubSyncConfirmed";
/** Set while saves should commit: from sign-in until sign-out. */
const ENABLED_KEY = "githubSyncEnabled";

export const DEFAULT_CONFIG: GitHubConfig = {
  repo: "",
  branch: "main",
  path: "",
  workflow: "build.yml",
};

const listeners = new Set<() => void>();
let cache: { raw: string | null; config: GitHubConfig } | undefined;

/** Earlier versions kept a pasted access token here. */
function withoutToken(raw: string | null): string | null {
  if (!raw?.includes('"token"')) return raw;
  try {
    const { token, ...rest } = JSON.parse(raw);
    if (token) enable();
    const next = JSON.stringify(rest);
    localStorage.setItem(CONFIG_KEY, next);
    return next;
  } catch {
    localStorage.removeItem(CONFIG_KEY);
    return null;
  }
}

export function loadConfig(): GitHubConfig {
  const raw = withoutToken(localStorage.getItem(CONFIG_KEY));
  if (!cache || cache.raw !== raw) {
    let stored: Partial<GitHubConfig> = {};
    try {
      stored = JSON.parse(raw ?? "{}");
    } catch {
      // ignore a corrupt entry
    }
    cache = { raw, config: { ...DEFAULT_CONFIG, ...stored } };
  }
  return cache.config;
}

export function saveConfig(config: GitHubConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  enable();
  listeners.forEach((listener) => listener());
}

export const enable = () => localStorage.setItem(ENABLED_KEY, "1");

export function isEnabled() {
  loadConfig();
  return localStorage.getItem(ENABLED_KEY) === "1";
}

/** Stops committing, and requires a new approval before doing so again. */
export function disconnect() {
  localStorage.removeItem(CONFIRMED_KEY);
  localStorage.removeItem(ENABLED_KEY);
}

export function useGitHubConfig(): GitHubConfig {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    window.addEventListener("storage", listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", listener);
    };
  }, loadConfig);
}

const target = (config: GitHubConfig) =>
  `${config.repo}@${config.branch}:${config.path}`;

function confirmedTargets(): string[] {
  try {
    return JSON.parse(localStorage.getItem(CONFIRMED_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export const isConfirmed = (config: GitHubConfig) =>
  confirmedTargets().includes(target(config));

export function markConfirmed(config: GitHubConfig) {
  if (isConfirmed(config)) return;
  localStorage.setItem(
    CONFIRMED_KEY,
    JSON.stringify([...confirmedTargets(), target(config)]),
  );
}
