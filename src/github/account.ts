// What the signed-in user can choose from: repositories, keymaps, workflows.

import { createRequester, TokenSource } from "./client";

export interface Repository {
  fullName: string;
  defaultBranch: string;
}

const PAGE = 100;

export function createAccount(auth: TokenSource, fetcher?: typeof fetch) {
  const request = createRequester(auth, fetcher);
  const get = async (url: string, what: string) =>
    (await request(url, what)).json();

  async function getAll<T>(url: string, key: string, what: string) {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const body = await get(`${url}?per_page=${PAGE}&page=${page}`, what);
      items.push(...body[key]);
      if (body[key].length < PAGE) return items;
    }
  }

  return {
    async login(): Promise<string> {
      return (await get("/user", "your account")).login;
    },

    /** Repositories the app is installed on and the user can reach. */
    async repositories(): Promise<Repository[]> {
      const installations = await getAll<{ id: number }>(
        "/user/installations",
        "installations",
        "your installations",
      );
      const lists = await Promise.all(
        installations.map(({ id }) =>
          getAll<{ full_name: string; default_branch: string }>(
            `/user/installations/${id}/repositories`,
            "repositories",
            "your repositories",
          ),
        ),
      );
      return lists
        .flat()
        .map((r) => ({
          fullName: r.full_name,
          defaultBranch: r.default_branch,
        }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
    },

    async keymaps(repo: string, branch: string): Promise<string[]> {
      const body = await get(
        `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
        `branch ${branch} of ${repo}`,
      );
      return (body.tree as { type: string; path: string }[])
        .filter((e) => e.type === "blob" && e.path.endsWith(".keymap"))
        .map((e) => e.path);
    },

    /** File names of the repository's workflows. */
    async workflows(repo: string): Promise<string[]> {
      const all = await getAll<{ path: string }>(
        `/repos/${repo}/actions/workflows`,
        "workflows",
        `the workflows of ${repo}`,
      );
      return all
        .map((w) => w.path)
        .filter((path) => path.startsWith(".github/workflows/"))
        .map((path) => path.slice(".github/workflows/".length));
    },
  };
}
