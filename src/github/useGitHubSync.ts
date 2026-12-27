import { useCallback, useRef, useState } from "react";

import { tokens } from "./auth";
import { ConversionError } from "./errors";
import { createGitHubClient } from "./client";
import type { KeyboardState } from "./keymapSync";
import { isConfirmed, isEnabled, loadConfig, markConfirmed } from "./settings";
import { Proposal, syncToGitHub } from "./sync";

export type SyncStatus =
  | { state: "idle" }
  | { state: "working"; text: string }
  | { state: "confirm"; proposal: Proposal }
  | { state: "success"; text: string; url?: string; linkLabel?: string }
  /** The diff was dismissed: saved to the keyboard, not committed. */
  | { state: "cancelled" }
  | { state: "error"; title: string; problems: string[]; retry?: () => void };

function problemsOf(error: unknown): string[] {
  if (error instanceof ConversionError) return error.problems;
  return [error instanceof Error ? error.message : "Something went wrong."];
}

export function useGitHubSync() {
  const [status, setStatus] = useState<SyncStatus>({ state: "idle" });
  // The keyboard state as last saved; a retry commits this, not later edits.
  const snapshot = useRef<KeyboardState>();
  const queue = useRef<Promise<void>>(Promise.resolve());

  const run = useCallback((approved?: Proposal) => {
    const task = async () => {
      const keyboard = snapshot.current;
      const config = loadConfig();
      if (!keyboard || !isEnabled()) {
        setStatus({ state: "idle" });
        return;
      }
      setStatus({ state: "working", text: "Syncing to GitHub..." });
      try {
        const outcome = await syncToGitHub(
          createGitHubClient(config, tokens),
          keyboard,
          { confirm: !isConfirmed(config), approved },
        );
        if (outcome.status === "confirm") {
          setStatus({ state: "confirm", proposal: outcome.proposal });
        } else if (outcome.status === "noop") {
          setStatus({
            state: "success",
            text: "GitHub already matches the keyboard.",
          });
        } else {
          markConfirmed(config);
          setStatus({
            state: "success",
            text: `Committed "${outcome.message}"`,
            url: outcome.url,
            linkLabel: "View commit",
          });
        }
      } catch (error) {
        setStatus({
          state: "error",
          title: "Saved to the keyboard, but not committed to GitHub",
          problems: problemsOf(error),
          retry: () => run(),
        });
      }
    };
    queue.current = queue.current.then(task);
  }, []);

  /** Call after the keyboard has saved successfully. */
  const sync = useCallback(
    (read: () => Promise<KeyboardState>) => {
      if (!isEnabled() || !loadConfig().repo) return;
      setStatus({ state: "working", text: "Reading the keyboard..." });
      const attempt = async () => {
        try {
          snapshot.current = await read();
          run();
        } catch (error) {
          snapshot.current = undefined;
          setStatus({
            state: "error",
            title: "Saved to the keyboard, but not committed to GitHub",
            problems: problemsOf(error),
            retry: attempt,
          });
        }
      };
      attempt();
    },
    [run],
  );

  const buildFirmware = useCallback(async () => {
    const config = loadConfig();
    setStatus({ state: "working", text: "Starting the firmware build..." });
    try {
      await createGitHubClient(config, tokens).dispatchWorkflow();
      setStatus({
        state: "success",
        text: `Firmware build requested on ${config.branch}.`,
        url: `https://github.com/${config.repo}/actions`,
        linkLabel: "Open Actions",
      });
    } catch (error) {
      setStatus({
        state: "error",
        title: "Could not start the firmware build",
        problems: problemsOf(error),
        retry: () => buildFirmware(),
      });
    }
  }, []);

  const dismiss = useCallback(() => setStatus({ state: "idle" }), []);
  const cancel = useCallback(() => setStatus({ state: "cancelled" }), []);
  const review = useCallback(() => run(), [run]);

  return {
    status,
    sync,
    confirm: run,
    cancel,
    review,
    dismiss,
    buildFirmware,
  };
}
