import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { tokens } from "../github/auth";
import {
  changedBehaviors,
  commitBehaviors,
  proposeBehaviors,
} from "../github/behaviorDraft";
import {
  applyOperation,
  applyOperations,
  Operation,
  readBehaviors,
} from "../github/behaviorFile";
import { createGitHubClient, GitHubConfig } from "../github/client";
import { ConversionError } from "../github/errors";
import type { Proposal } from "../github/sync";

export const problemsOfError = (error: unknown): string[] =>
  error instanceof ConversionError
    ? error.problems
    : [error instanceof Error ? error.message : "Something went wrong."];

export interface Committed {
  url?: string;
  message: string;
  repo: string;
}

const targetOf = (c: GitHubConfig) => `${c.repo} / ${c.branch} / ${c.path}`;

/**
 * The keymap file on GitHub plus the edits not committed yet. `ready` says that
 * the sign-in and the settings allow reading it.
 */
export function useBehaviorDraft(
  config: GitHubConfig,
  active: boolean,
  ready: boolean,
) {
  const target = targetOf(config);
  const [base, setBase] = useState<{ text: string; target: string }>();
  const [draft, setDraft] = useState<{ ops: Operation[]; target: string }>({
    ops: [],
    target,
  });
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string[]>();
  const [notice, setNotice] = useState<string>();
  const [proposal, setProposal] = useState<Proposal>();
  const [committed, setCommitted] = useState<Committed>();
  // Only the answer to the latest read counts.
  const request = useRef(0);
  /** The `load` whose read is under way. */
  const reading = useRef<() => Promise<void>>();

  const { ops } = draft;
  const foreign = ops.length > 0 && draft.target !== target;

  const load = useCallback(
    async function read() {
      reading.current = read;
      const id = ++request.current;
      setBusy("Reading the keymap from GitHub...");
      setError(undefined);
      try {
        const file = await createGitHubClient(config, tokens).getFile();
        if (id !== request.current) return;
        setBase({ text: file.text, target: targetOf(config) });
      } catch (e) {
        if (id !== request.current) return;
        setError(problemsOfError(e));
      }
      reading.current = undefined;
      setBusy(undefined);
    },
    [config],
  );

  // Read as soon as possible, for the names the key editor shows, and again on
  // each visit of the tab.
  const seen = useRef<{ active: boolean; load?: typeof load }>({
    active: false,
  });
  useEffect(() => {
    const before = seen.current;
    seen.current = { active, load: ready ? load : undefined };
    if (!ready || reading.current === load) return;
    if (before.load !== load || (active && !before.active)) load();
  }, [active, ready, load]);

  useEffect(() => {
    if (!ops.length) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [ops.length]);

  /** What the file would hold, or why the draft no longer applies to it. */
  const view = useMemo(() => {
    if (!base || base.target !== target) return undefined;
    let text = base.text;
    let conflict: string[] | undefined;
    try {
      if (!foreign) text = applyOperations(base.text, ops);
    } catch (e) {
      conflict = problemsOfError(e);
    }
    try {
      return {
        text,
        file: readBehaviors(text),
        conflict,
        changed: changedBehaviors(base.text, text),
      };
    } catch (e) {
      return { text, file: undefined, conflict: problemsOfError(e) };
    }
  }, [base, target, ops, foreign]);

  /** Adds an edit to the draft. Throws when the file does not allow it. */
  const apply = useCallback(
    (op: Operation) => {
      if (!view || !base) return;
      const next = applyOperation(view.text, op);
      if (next === view.text) return;
      setCommitted(undefined);
      setNotice(undefined);
      setDraft({ target, ops: next === base.text ? [] : [...ops, op] });
    },
    [view, base, target, ops],
  );

  const discard = useCallback(() => {
    setDraft({ ops: [], target });
    setNotice(undefined);
    setError(undefined);
  }, [target]);

  const run = async (text: string, task: () => Promise<void>) => {
    setBusy(text);
    setError(undefined);
    setNotice(undefined);
    try {
      await task();
    } catch (e) {
      setError(problemsOfError(e));
    }
    setBusy(undefined);
  };

  const review = () =>
    run("Reading the keymap from GitHub...", async () => {
      const next = await proposeBehaviors(
        createGitHubClient(config, tokens),
        ops,
      );
      if (!next) {
        setDraft({ ops: [], target });
        setNotice("GitHub already has these changes.");
        await load();
        return;
      }
      setBase({ text: next.before, target });
      setProposal(next);
    });

  const confirm = (approved: Proposal) => {
    setProposal(undefined);
    return run("Committing...", async () => {
      const outcome = await commitBehaviors(
        createGitHubClient(config, tokens),
        ops,
        approved,
      );
      if (outcome.status === "review") {
        setNotice("The file changed on GitHub. Review the new diff.");
        setBase({ text: outcome.proposal.before, target });
        setProposal(outcome.proposal);
        return;
      }
      setDraft({ ops: [], target });
      if (outcome.status === "committed") {
        // A read begun before the commit must not bring the old file back.
        request.current++;
        reading.current = undefined;
        setBase({ text: outcome.text, target });
        setCommitted({
          url: outcome.url,
          message: approved.message,
          repo: config.repo,
        });
      } else {
        setNotice("GitHub already has these changes.");
        await load();
      }
    });
  };

  /** Node name to display-name in the committed file, never the draft. */
  const displayNames = useMemo(() => {
    const names = new Map<string, string>();
    if (!ready || !base || base.target !== target) return names;
    try {
      for (const b of readBehaviors(base.text).custom) {
        if (b.displayName) names.set(b.name, b.displayName);
      }
    } catch {
      // Unreadable: the keyboard's names are shown.
    }
    return names;
  }, [ready, base, target]);

  return {
    displayNames,
    target,
    draftTarget: draft.target,
    foreign,
    changes: ops.length,
    view,
    busy,
    error,
    notice,
    proposal,
    committed,
    apply,
    discard,
    load,
    review,
    confirm,
    cancelReview: () => setProposal(undefined),
    dismissCommitted: () => setCommitted(undefined),
  };
}
