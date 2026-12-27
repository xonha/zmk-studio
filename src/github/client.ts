// Minimal GitHub REST client. The token is only ever sent to api.github.com, in
// the Authorization header, and never appears in an error.

const API = "https://api.github.com";

export interface GitHubConfig {
  /** owner/name */
  repo: string;
  branch: string;
  /** Path of the .keymap inside the repository. */
  path: string;
  /** File name of the firmware workflow. */
  workflow: string;
}

export interface Token {
  token: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
}

export interface TokenSource {
  /** A usable token. Pass the one GitHub answered 401 to, to get another. */
  get(rejected?: Token): Promise<Token>;
}

export type GitHubErrorKind =
  | "auth"
  | "forbidden"
  | "not-found"
  | "conflict"
  | "network"
  | "invalid"
  | "other";

export class GitHubError extends Error {
  constructor(
    public kind: GitHubErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

export interface RepoFile {
  text: string;
  sha: string;
}

/** Returns why the configuration cannot be used, if it cannot. */
export function configProblem(config: GitHubConfig): string | undefined {
  const segments = (value: string) =>
    value.split("/").every((s) => s !== "" && s !== "." && s !== "..");
  if (!/^[\w.-]+\/[\w.-]+$/.test(config.repo) || !segments(config.repo)) {
    return "Repository must be written as owner/repo.";
  }
  if (!config.branch) return "Enter the branch.";
  if (!segments(config.path) || !config.path.endsWith(".keymap")) {
    return "Keymap path must be a .keymap file inside the repository.";
  }
  if (!/^[\w.-]+\.ya?ml$/.test(config.workflow)) {
    return "Workflow must be a .yml file name, such as build.yml.";
  }
  return undefined;
}

const encodePath = (path: string) =>
  path.split("/").map(encodeURIComponent).join("/");

function statusError(
  status: number,
  what: string,
  detail: string,
  rateLimited: boolean,
): GitHubError {
  if (status === 401) {
    return new GitHubError(
      "auth",
      "GitHub rejected the sign-in (401). Sign in again from the GitHub menu.",
    );
  }
  if (status === 403 || status === 429) {
    return new GitHubError(
      "forbidden",
      rateLimited
        ? "GitHub is rate limiting requests. Try again in a few minutes."
        : `GitHub refused access to ${what} (403). Check that the GitHub App is installed on this repository with Contents and Actions read and write.`,
    );
  }
  if (status === 404) {
    return new GitHubError(
      "not-found",
      `Could not find ${what} (404). Check the name, and that the GitHub App is installed on this repository.`,
    );
  }
  return new GitHubError(
    "other",
    `GitHub answered ${status} for ${what}${detail ? `: ${detail}` : "."}`,
  );
}

/** Authorized requests to api.github.com that fail with a readable error. */
export function createRequester(
  auth: TokenSource,
  fetcher: typeof fetch = (...args) => fetch(...args),
) {
  async function request(
    url: string,
    what: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<Response> {
    const send = async ({ token }: Token) => {
      try {
        return await fetcher(API + url, {
          method: init.method ?? "GET",
          // GitHub lets browsers cache reads; a stale sha would be a conflict.
          cache: "no-store",
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${token}`,
            "X-GitHub-Api-Version": "2022-11-28",
          },
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
        });
      } catch {
        throw new GitHubError(
          "network",
          "Could not reach GitHub. Check your connection and try again.",
        );
      }
    };
    let token = await auth.get();
    let response = await send(token);
    // GitHub did nothing with a 401, so writes can be repeated too.
    if (response.status === 401) {
      token = await auth.get(token);
      response = await send(token);
    }
    if (response.ok) return response;

    let detail = "";
    try {
      const body = await response.json();
      detail = String(body.message ?? "")
        .split(token.token)
        .join("***");
    } catch {
      // no JSON body
    }
    const isWrite = init.method === "PUT";
    if (
      isWrite &&
      (response.status === 409 ||
        (response.status === 422 && /sha|does not match/i.test(detail)))
    ) {
      throw new GitHubError(
        "conflict",
        "The keymap changed on GitHub while saving.",
      );
    }
    throw statusError(
      response.status,
      what,
      detail,
      response.status === 429 ||
        response.headers.get("x-ratelimit-remaining") === "0",
    );
  }

  return request;
}

export function createGitHubClient(
  config: GitHubConfig,
  auth: TokenSource,
  fetcher?: typeof fetch,
) {
  const problem = configProblem(config);
  if (problem) throw new GitHubError("invalid", problem);
  const repo = `/repos/${config.repo}`;
  const request = createRequester(auth, fetcher);

  const contents = `${repo}/contents/${encodePath(config.path)}`;
  const workflow = `${repo}/actions/workflows/${encodeURIComponent(config.workflow)}`;

  async function getFile(): Promise<RepoFile> {
    const what = `${config.path} on branch ${config.branch} of ${config.repo}`;
    const response = await request(
      `${contents}?ref=${encodeURIComponent(config.branch)}`,
      what,
    );
    try {
      const body = await response.json();
      if (body.type !== "file" || body.encoding !== "base64") throw new Error();
      const binary = atob(body.content.replace(/\s/g, ""));
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      // Keep a BOM, and refuse anything that would not round-trip.
      const text = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(bytes);
      return { text, sha: body.sha };
    } catch {
      throw new GitHubError("other", `Could not read ${what} as a text file.`);
    }
  }

  return {
    getFile,

    /** Commits the file; `sha` must still be the current one. */
    async putFile(
      text: string,
      sha: string,
      message: string,
    ): Promise<{ url?: string }> {
      const bytes = new TextEncoder().encode(text);
      const content = btoa(
        Array.from(bytes, (b) => String.fromCharCode(b)).join(""),
      );
      const response = await request(contents, `${config.repo}`, {
        method: "PUT",
        body: { message, content, sha, branch: config.branch },
      });
      const body = await response.json().catch(() => undefined);
      return { url: body?.commit?.html_url };
    },

    async dispatchWorkflow(): Promise<void> {
      await request(
        `${workflow}/dispatches`,
        `workflow ${config.workflow} of ${config.repo}`,
        { method: "POST", body: { ref: config.branch } },
      );
    },

    /** Read-only checks of the repository, keymap file and workflow. */
    async verify(): Promise<void> {
      await request(repo, `repository ${config.repo}`);
      await getFile();
      await request(workflow, `workflow ${config.workflow} of ${config.repo}`);
    },
  };
}

export type GitHubClient = ReturnType<typeof createGitHubClient>;

export const actionsUrl = (repo: string) =>
  `https://github.com/${repo}/actions`;
