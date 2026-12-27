import { useMemo } from "react";
import { Button } from "react-aria-components";

import { GenericModal } from "../GenericModal";
import { useModalRef } from "../misc/useModalRef";
import { diffLines } from "./diff";
import type { Proposal } from "./sync";

export interface GitHubDiffModalProps {
  proposal?: Proposal;
  target: string;
  title?: string;
  /** What committing means, under the diff. */
  note?: string;
  onConfirm: (proposal: Proposal) => void;
  onCancel: () => void;
}

const button = "rounded bg-base-200 hover:bg-base-300 px-3 py-2";

const styles = {
  same: "",
  gap: "opacity-50",
  add: "bg-green-500/20",
  remove: "bg-red-500/20",
};
const marks = { same: " ", gap: " ", add: "+", remove: "-" };

export const GitHubDiffModal = ({
  proposal,
  target,
  title = "Review the first commit",
  note = "Later saves to this file commit without asking.",
  onConfirm,
  onCancel,
}: GitHubDiffModalProps) => {
  const ref = useModalRef(!!proposal);
  const lines = useMemo(
    () => (proposal ? diffLines(proposal.before, proposal.after) : []),
    [proposal],
  );

  return (
    <GenericModal
      ref={ref}
      // Also fires when the dialog is closed after confirming.
      onClose={() => proposal && onCancel()}
      className="w-[70rem] max-w-[90vw]"
    >
      <h2 className="mb-2 text-lg">{title}</h2>
      <p>
        {target}
        <br />
        Commit message: <code>{proposal?.message}</code>
      </p>
      <pre className="my-3 max-h-[55vh] overflow-auto rounded bg-base-200 py-2 text-[0.75rem] leading-5">
        <div className="w-max min-w-full">
          {lines.map((line, i) => (
            <div key={i} className={`px-2 ${styles[line.type]}`}>
              {line.type === "gap" ? "..." : `${marks[line.type]} ${line.text}`}
            </div>
          ))}
        </div>
      </pre>
      <p>{note}</p>
      <div className="flex justify-end gap-3 mt-2">
        <Button className={button} onPress={onCancel}>
          Cancel
        </Button>
        <Button
          className={button}
          onPress={() => proposal && onConfirm(proposal)}
        >
          Commit
        </Button>
      </div>
    </GenericModal>
  );
};
