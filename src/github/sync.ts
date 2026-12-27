// Reads the keymap, applies the keyboard state and commits the result.

import { GitHubClient, GitHubError } from "./client";
import { KeyboardState, syncKeymap } from "./keymapSync";

export interface Proposal {
  before: string;
  after: string;
  sha: string;
  message: string;
}

export type SyncOutcome =
  | { status: "noop" }
  | { status: "committed"; message: string; url?: string }
  /** Waiting for the user to approve the diff. */
  | { status: "confirm"; proposal: Proposal };

export const commitMessage = (layers: string[]) =>
  `update keymap: ${layers.join(", ")}`;

async function propose(
  client: GitHubClient,
  keyboard: KeyboardState,
): Promise<Proposal | undefined> {
  const file = await client.getFile();
  const result = syncKeymap(file.text, keyboard);
  if (!result.changed) return undefined;
  return {
    before: file.text,
    after: result.text,
    sha: file.sha,
    message: commitMessage(result.changedLayers),
  };
}

const sameChange = (a: Proposal, b: Proposal) =>
  a.before === b.before && a.after === b.after;

export interface SyncOptions {
  /** Ask before committing. */
  confirm: boolean;
  /** The proposal the user has just approved. */
  approved?: Proposal;
}

/**
 * Commits what differs. A concurrent change to the file is re-read and
 * recomputed, never overwritten; with `confirm` set, a recomputed change that
 * the user has not seen goes back to them.
 */
export async function syncToGitHub(
  client: GitHubClient,
  keyboard: KeyboardState,
  { confirm, approved }: SyncOptions,
  attempts = 3,
): Promise<SyncOutcome> {
  for (let attempt = 1; ; attempt++) {
    const proposal = await propose(client, keyboard);
    if (!proposal) return { status: "noop" };
    if (confirm && !(approved && sameChange(approved, proposal))) {
      return { status: "confirm", proposal };
    }
    try {
      const { url } = await client.putFile(
        proposal.after,
        proposal.sha,
        proposal.message,
      );
      return { status: "committed", message: proposal.message, url };
    } catch (error) {
      const conflict =
        error instanceof GitHubError && error.kind === "conflict";
      if (!conflict || attempt >= attempts) throw error;
    }
  }
}
