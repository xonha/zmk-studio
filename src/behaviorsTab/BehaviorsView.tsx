import { ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Copy, Pencil, Trash2 } from "lucide-react";
import { LockState } from "@zmkfirmware/zmk-studio-ts-client/core";

import { useSession } from "../github/auth";
import {
  CustomBehavior,
  HoldTapSettings,
  isPredefinedHoldTap,
  PREDEFINED_HOLD_TAPS,
  PredefinedHoldTap,
  Reconfiguration,
} from "../github/behaviorFile";
import { actionsUrl, configProblem } from "../github/client";
import { GitHubDiffModal } from "../github/GitHubDiffModal";
import { GitHubSettingsModal } from "../github/GitHubSettingsModal";
import { pickerKeys } from "../github/keyPositions";
import { useGitHubConfig } from "../github/settings";
import { ExternalLink } from "../misc/ExternalLink";
import { ConnectionContext } from "../rpc/ConnectionContext";
import { LockStateContext } from "../rpc/LockStateContext";
import { useConnectedDeviceData } from "../rpc/useConnectedDeviceData";
import { useSub } from "../usePubSub";
import { HoldTapForm, HoldTapModal } from "./HoldTapModal";
import { problemsOfError, useBehaviorDraft } from "./useBehaviorDraft";

const divider =
  "border-[color:color-mix(in_srgb,currentColor_12%,transparent)]";
const button =
  "rounded bg-base-300 hover:bg-base-200 px-3 py-1.5 disabled:opacity-40";
const primary =
  "rounded bg-primary text-primary-content px-3 py-1.5 disabled:opacity-40";

const Action = ({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    disabled={disabled}
    onClick={onClick}
    className="p-2 rounded enabled:hover:bg-base-300 disabled:opacity-30"
  >
    {children}
  </button>
);

const Section = ({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) => (
  <section
    aria-label={title}
    className="flex flex-col gap-2 rounded-lg bg-base-100 p-4"
  >
    <h2 className="text-lg">{title}</h2>
    <p className="text-[0.75rem] opacity-70">{description}</p>
    {children}
  </section>
);

const Row = ({
  name,
  detail,
  compatible,
  note,
  actions,
}: {
  name: string;
  detail?: string;
  compatible: string;
  note?: ReactNode;
  actions: ReactNode;
}) => (
  <li
    className={`flex flex-wrap items-center gap-x-4 gap-y-1 py-2 border-t ${divider}`}
  >
    <div className="min-w-0 flex-1 basis-52">
      <p className="break-words">
        <code className="font-semibold">{name}</code>{" "}
        {detail && <span className="opacity-70">({detail})</span>}
      </p>
      <p className="text-[0.75rem] opacity-70 break-words">{compatible}</p>
      {note && <p className="text-[0.75rem] break-words">{note}</p>}
    </div>
    <div className="flex ml-auto">{actions}</div>
  </li>
);

const summary = (v: HoldTapSettings) =>
  [
    v.flavor,
    v.tappingTermMs !== undefined && `tapping-term-ms ${v.tappingTermMs}`,
    v.quickTapMs !== undefined && `quick-tap-ms ${v.quickTapMs}`,
    v.requirePriorIdleMs !== undefined &&
      `require-prior-idle-ms ${v.requirePriorIdleMs}`,
    v.positions && `${v.positions.length} trigger positions`,
    ...v.flags,
  ]
    .filter(Boolean)
    .join(", ");

const Icon = { className: "size-4", "aria-hidden": true } as const;

/** Edits the behaviors of the keymap file on GitHub. Stays mounted. */
export const BehaviorsView = ({
  active,
  onDisplayNames,
}: {
  active: boolean;
  onDisplayNames: (names: ReadonlyMap<string, string>) => void;
}) => {
  const config = useGitHubConfig();
  const session = useSession();
  const signedIn = session.status === "signed-in";
  const ready = signedIn && !configProblem(config);
  const draft = useBehaviorDraft(config, active, ready);
  const { displayNames } = draft;
  useEffect(() => onDisplayNames(displayNames), [displayNames, onDisplayNames]);
  const [form, setForm] = useState<HoldTapForm>();
  const [refused, setRefused] = useState<string[]>();
  const [showSettings, setShowSettings] = useState(false);

  const { conn } = useContext(ConnectionContext);
  const unlocked =
    useContext(LockStateContext) ===
    LockState.ZMK_STUDIO_CORE_LOCK_STATE_UNLOCKED;
  const [layouts] = useConnectedDeviceData(
    { keymap: { getPhysicalLayouts: true } },
    (r) => r.keymap?.getPhysicalLayouts,
    true,
  );
  const [unsaved, setUnsaved] = useConnectedDeviceData<boolean>(
    { keymap: { checkUnsavedChanges: true } },
    (r) => r.keymap?.checkUnsavedChanges,
    true,
  );
  useSub("rpc_notification.keymap.unsavedChangesStatusChanged", setUnsaved);

  // The outcome of a commit is shown at the top.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (draft.committed) scroller.current?.scrollTo({ top: 0 });
  }, [draft.committed]);

  const file = draft.view?.file;
  const changed = draft.view?.changed ?? [];
  const conflict = draft.view?.conflict;
  // A draft that no longer applies can only be discarded.
  const locked = !!conflict || draft.foreign || !!draft.busy;

  const attempt = (change: () => void) => {
    setRefused(undefined);
    try {
      change();
    } catch (e) {
      setRefused(problemsOfError(e));
    }
  };

  const editCustom = (b: CustomBehavior) =>
    setForm({
      kind: "behavior",
      title: `Edit &${b.label}`,
      current: b.name,
      initial: b.values!,
      save: (values) =>
        draft.apply({
          kind: "edit",
          name: b.name,
          expect: b.source,
          values,
        }),
    });

  const duplicate = (b: CustomBehavior) =>
    setForm({
      kind: "behavior",
      title: `Duplicate &${b.label}`,
      initial: {
        ...b.values!,
        label: `${b.label}_copy`,
        name: `${b.name}_copy`,
        displayName: undefined,
      },
      save: (values) =>
        draft.apply({
          kind: "add",
          from: { name: b.name, expect: b.source },
          values,
        }),
    });

  const addCustom = () =>
    setForm({
      kind: "behavior",
      title: "New hold-tap behavior",
      initial: {},
      save: (values) => draft.apply({ kind: "add", values }),
    });

  const reconfigure = (ref: PredefinedHoldTap, existing?: Reconfiguration) =>
    setForm({
      kind: "reconfiguration",
      behavior: ref,
      title: `Reconfigure &${ref}`,
      initial: existing?.values,
      save: (values) =>
        draft.apply({
          kind: "reconfigure",
          ref,
          expect: existing?.source,
          values,
        }),
    });

  const missing = (
    Object.keys(PREDEFINED_HOLD_TAPS) as PredefinedHoldTap[]
  ).filter((ref) => !file?.reconfigurations.some((r) => r.ref === ref));

  const alert = (title: string, problems: string[], actions?: ReactNode) => (
    <div role="alert" className="rounded-lg bg-base-100 p-4">
      <p className="text-red-600 font-semibold">{title}</p>
      {problems.map((p) => (
        <p key={p} className="break-words">
          {p}
        </p>
      ))}
      {actions && <div className="flex gap-2 mt-2">{actions}</div>}
    </div>
  );

  return (
    <div
      ref={scroller}
      className={
        active ? "min-h-0 min-w-0 overflow-auto bg-base-300" : "hidden"
      }
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-3 p-3">
        <p>
          These changes are made to your keymap file on GitHub, not to the
          keyboard. After committing, build the firmware and flash it.
        </p>

        {!ready && (
          <div className="rounded-lg bg-base-100 p-4 flex flex-col gap-2 items-start">
            <p>
              {signedIn
                ? "Choose the repository and keymap file to edit."
                : "Behaviors are read from your ZMK config repository: sign in with GitHub to edit them."}
            </p>
            <button
              type="button"
              className={primary}
              onClick={() => setShowSettings(true)}
            >
              GitHub settings
            </button>
          </div>
        )}
        <GitHubSettingsModal
          open={showSettings}
          onClose={() => setShowSettings(false)}
          unsavedChanges={!!conn && unlocked && unsaved !== false}
        />

        {draft.committed && (
          <div role="status" className="rounded-lg bg-base-100 p-4">
            <p className="font-semibold">
              Committed "{draft.committed.message}"
            </p>
            <p>
              Now build the firmware and flash it. New behaviors show up in the
              key editor only after flashing.
            </p>
            <div className="flex flex-wrap items-center gap-4 mt-2">
              {draft.committed.url && (
                <ExternalLink href={draft.committed.url}>
                  View commit
                </ExternalLink>
              )}
              <ExternalLink href={actionsUrl(draft.committed.repo)}>
                Open Actions to build
              </ExternalLink>
              <button
                type="button"
                className={`${button} ml-auto`}
                onClick={draft.dismissCommitted}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {draft.changes > 0 && (
          <div
            className={`sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border ${divider} bg-base-100 p-3 shadow`}
          >
            <p className="mr-auto break-words">
              {changed.length
                ? `Not committed: ${changed.join(", ")}`
                : "Changes not committed"}
            </p>
            <button
              type="button"
              className={button}
              disabled={!!draft.busy}
              onClick={() => {
                if (window.confirm("Discard the changes not committed?")) {
                  setRefused(undefined);
                  draft.discard();
                }
              }}
            >
              Discard
            </button>
            <button
              type="button"
              className={primary}
              disabled={locked || !ready}
              onClick={draft.review}
            >
              Review and commit
            </button>
          </div>
        )}

        {draft.busy && <p role="status">{draft.busy}</p>}
        {draft.notice && <p role="status">{draft.notice}</p>}
        {draft.foreign &&
          alert("This draft is for another file", [
            `It was made for ${draft.draftTarget}. Choose that file again in the GitHub settings, or discard the draft.`,
          ])}
        {conflict &&
          alert(
            draft.changes
              ? "The draft no longer fits the file on GitHub"
              : "This keymap cannot be edited here",
            conflict,
          )}
        {draft.error &&
          alert(
            "GitHub request failed",
            draft.error,
            <button type="button" className={button} onClick={draft.load}>
              Try again
            </button>,
          )}
        {refused && alert("That change cannot be made", refused)}

        {ready && file && (
          <>
            <p className="text-[0.75rem] opacity-70 break-words">
              {draft.target}
              <button
                type="button"
                className="ml-2 underline"
                disabled={!!draft.busy}
                onClick={draft.load}
              >
                Reload
              </button>
            </p>
            <Section
              title="Custom behaviors"
              description="Behaviors this keymap defines. Only hold-taps can be edited here."
            >
              <ul>
                {file.custom.map((b) => {
                  const ref = b.label ? `&${b.label}` : b.name;
                  const editable = !!b.values && !locked;
                  return (
                    <Row
                      key={b.name}
                      name={ref}
                      detail={
                        b.displayName ? `${b.displayName} · ${b.name}` : b.name
                      }
                      compatible={b.compatible}
                      note={
                        <>
                          {b.readOnly && (
                            <span className="block">
                              Read-only: {b.readOnly}
                            </span>
                          )}
                          {b.uses.length ? (
                            <span className="block">
                              Used {b.uses.length}{" "}
                              {b.uses.length === 1 ? "time" : "times"}:{" "}
                              {b.uses.join("; ")}
                            </span>
                          ) : (
                            <span className="block">Not used</span>
                          )}
                        </>
                      }
                      actions={
                        <>
                          <Action
                            label={`Edit ${ref}`}
                            disabled={!editable}
                            onClick={() => editCustom(b)}
                          >
                            <Pencil {...Icon} />
                          </Action>
                          <Action
                            label={`Duplicate ${ref}`}
                            disabled={!editable}
                            onClick={() => duplicate(b)}
                          >
                            <Copy {...Icon} />
                          </Action>
                          <Action
                            label={
                              b.uses.length
                                ? `Cannot delete ${ref} while it is used`
                                : `Delete ${ref}`
                            }
                            disabled={!editable || b.uses.length > 0}
                            onClick={() =>
                              attempt(() =>
                                draft.apply({
                                  kind: "delete",
                                  name: b.name,
                                  expect: b.source,
                                }),
                              )
                            }
                          >
                            <Trash2 {...Icon} />
                          </Action>
                        </>
                      }
                    />
                  );
                })}
              </ul>
              {!file.custom.length && <p>No custom behaviors yet.</p>}
              <button
                type="button"
                className={`${button} self-start`}
                disabled={locked}
                onClick={addCustom}
              >
                Add hold-tap behavior
              </button>
            </Section>
            <Section
              title="Reconfigurations"
              description="Changes this keymap makes to the behaviors ZMK already has."
            >
              <ul>
                {file.reconfigurations.map((r, i) => (
                  <Row
                    key={`${r.ref}-${i}`}
                    name={`&${r.ref}`}
                    compatible={r.compatible}
                    note={
                      r.values ? summary(r.values) : `Read-only: ${r.readOnly}`
                    }
                    actions={
                      <>
                        <Action
                          label={`Edit &${r.ref} reconfiguration`}
                          disabled={!r.values || locked}
                          onClick={() => {
                            if (isPredefinedHoldTap(r.ref)) {
                              reconfigure(r.ref, r);
                            }
                          }}
                        >
                          <Pencil {...Icon} />
                        </Action>
                        <Action
                          label={`Remove &${r.ref} reconfiguration`}
                          disabled={!r.values || locked}
                          onClick={() =>
                            attempt(() =>
                              draft.apply({
                                kind: "unreconfigure",
                                ref: r.ref,
                                expect: r.source,
                              }),
                            )
                          }
                        >
                          <Trash2 {...Icon} />
                        </Action>
                      </>
                    }
                  />
                ))}
              </ul>
              {!file.reconfigurations.length && <p>None yet.</p>}
              <div className="flex flex-wrap gap-2">
                {missing.map((ref) => (
                  <button
                    key={ref}
                    type="button"
                    className={button}
                    disabled={locked}
                    onClick={() => reconfigure(ref)}
                  >
                    Reconfigure &{ref} ({PREDEFINED_HOLD_TAPS[ref].title})
                  </button>
                ))}
              </div>
            </Section>
          </>
        )}
      </div>

      {form && file && draft.view && (
        <HoldTapModal
          {...form}
          source={draft.view.text}
          file={file}
          keys={pickerKeys(file.keyCount, config.path, layouts)}
          onClose={() => setForm(undefined)}
        />
      )}
      <GitHubDiffModal
        proposal={draft.proposal}
        target={draft.target}
        title="Review the behavior changes"
        note="This commits to GitHub only. Build and flash the firmware to use it."
        onConfirm={draft.confirm}
        onCancel={draft.cancelReview}
      />
    </div>
  );
};
