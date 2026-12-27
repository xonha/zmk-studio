import { useEffect } from "react";
import { Button } from "react-aria-components";

import { ExternalLink } from "../misc/ExternalLink";
import type { SyncStatus } from "./useGitHubSync";

export interface GitHubSyncStatusProps {
  status: SyncStatus;
  onReview: () => void;
  onDismiss: () => void;
}

const button = "rounded bg-base-200 hover:bg-base-300 px-3 py-1";

export const GitHubSyncStatus = ({
  status,
  onReview,
  onDismiss,
}: GitHubSyncStatusProps) => {
  useEffect(() => {
    if (status.state !== "success") return;
    const timer = setTimeout(onDismiss, 10000);
    return () => clearTimeout(timer);
  }, [status, onDismiss]);

  if (status.state === "idle" || status.state === "confirm") return null;

  return (
    <div
      role={status.state === "error" ? "alert" : "status"}
      className="fixed bottom-12 right-3 z-10 w-96 max-w-[90vw] rounded-lg border border-base-300 bg-base-100 p-3 text-base-content shadow-lg"
    >
      {status.state === "working" && <p>{status.text}</p>}
      {status.state === "cancelled" && (
        <p>Saved to the keyboard. Nothing was committed to GitHub.</p>
      )}
      {status.state === "success" && (
        <p>
          {status.text}{" "}
          {status.url && (
            <ExternalLink href={status.url}>{status.linkLabel}</ExternalLink>
          )}
        </p>
      )}
      {status.state === "error" && (
        <>
          <p className="font-bold text-red-600">{status.title}</p>
          <ul className="my-1 max-h-48 overflow-auto">
            {status.problems.map((problem, i) => (
              <li key={i}>{problem}</li>
            ))}
          </ul>
        </>
      )}
      {status.state !== "working" && (
        <div className="mt-2 flex justify-end gap-2">
          {status.state === "error" && status.retry && (
            <Button className={button} onPress={status.retry}>
              Retry
            </Button>
          )}
          {status.state === "cancelled" && (
            <Button className={button} onPress={onReview}>
              Review again
            </Button>
          )}
          <Button className={button} onPress={onDismiss}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
};
