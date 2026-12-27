// Commits a draft of behavior edits. The file is read again every time, so that
// a change made meanwhile, such as by saving the keymap, is never overwritten.

import { GitHubClient, GitHubError } from "./client";
import { applyOperations, Operation, readBehaviors } from "./behaviorFile";
import type { Proposal } from "./sync";

export type CommitOutcome =
  | { status: "noop" }
  | { status: "committed"; url?: string; text: string }
  /** The file changed: the user has to see the new diff. */
  | { status: "review"; proposal: Proposal };

/** The labels of the behaviors that differ between two versions of the file. */
export function changedBehaviors(before: string, after: string): string[] {
  const list = (source: string) => {
    const { custom, reconfigurations } = readBehaviors(source);
    return new Map([
      ...custom.map((c) => [c.label ?? c.name, c.source] as const),
      ...reconfigurations.map((r) => [r.ref, r.source] as const),
    ]);
  };
  const [old, now] = [list(before), list(after)];
  return [...new Set([...old.keys(), ...now.keys()])].filter(
    (label) => old.get(label) !== now.get(label),
  );
}

/**
 * The draft applied to the file as it is now, or undefined when that changes
 * nothing. Throws a ConversionError when the two cannot be combined.
 */
export async function proposeBehaviors(
  client: GitHubClient,
  ops: Operation[],
): Promise<Proposal | undefined> {
  const file = await client.getFile();
  const after = applyOperations(file.text, ops);
  if (after === file.text) return undefined;
  return {
    before: file.text,
    after,
    sha: file.sha,
    message: `update behaviors: ${changedBehaviors(file.text, after).join(", ")}`,
  };
}

export async function commitBehaviors(
  client: GitHubClient,
  ops: Operation[],
  approved: Proposal,
): Promise<CommitOutcome> {
  const proposal = await proposeBehaviors(client, ops);
  if (!proposal) return { status: "noop" };
  if (
    proposal.before !== approved.before ||
    proposal.after !== approved.after
  ) {
    return { status: "review", proposal };
  }
  try {
    const { url } = await client.putFile(
      proposal.after,
      proposal.sha,
      proposal.message,
    );
    return { status: "committed", url, text: proposal.after };
  } catch (error) {
    if (!(error instanceof GitHubError && error.kind === "conflict")) {
      throw error;
    }
    const next = await proposeBehaviors(client, ops);
    return next ? { status: "review", proposal: next } : { status: "noop" };
  }
}
