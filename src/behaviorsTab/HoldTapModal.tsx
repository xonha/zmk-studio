import { FormEvent, ReactNode, useId, useState } from "react";

import {
  bindingChoices,
  FLAGS,
  FLAVORS,
  Flag,
  HoldTapSettings,
  HoldTapValues,
  PREDEFINED_HOLD_TAPS,
  PredefinedHoldTap,
  Problems,
  problemsOf,
  settingsProblems,
  BehaviorFile,
} from "../github/behaviorFile";
import type { PickerKey } from "../github/keyPositions";
import { GenericModal } from "../GenericModal";
import { useModalRef } from "../misc/useModalRef";
import { PositionPicker } from "./PositionPicker";
import { problemsOfError } from "./useBehaviorDraft";

/** What is being edited. */
export type HoldTapForm =
  | {
      kind: "behavior";
      title: string;
      /** Node name of the behavior being changed; absent for a new one. */
      current?: string;
      initial: Partial<HoldTapValues>;
      save: (values: HoldTapValues) => void;
    }
  | {
      kind: "reconfiguration";
      title: string;
      /** The predefined hold-tap being changed. */
      behavior: PredefinedHoldTap;
      initial?: HoldTapSettings;
      save: (values: HoldTapSettings) => void;
    };

export type HoldTapModalProps = HoldTapForm & {
  /** The file with the draft applied. */
  source: string;
  file: BehaviorFile;
  keys: PickerKey[];
  onClose: () => void;
};

const FLAVOR_HELP: Record<(typeof FLAVORS)[number], string> = {
  "hold-preferred":
    "Holds once the term ends or as soon as another key is pressed.",
  balanced:
    "Holds once the term ends or when another key is pressed and released inside it.",
  "tap-preferred": "Holds only once the term ends.",
  "tap-unless-interrupted":
    "Taps, unless another key is pressed inside the term.",
};

const FLAG_HELP: Record<Flag, string> = {
  "hold-trigger-on-release":
    "Judges the positions above when the other key is released, so that holds can be combined.",
  "hold-while-undecided":
    "Sends the hold right away, and takes it back if it turns out to be a tap.",
  "hold-while-undecided-linger":
    "Keeps that early hold until the key is released, even after a tap.",
  "retro-tap":
    "Taps on release when the key was held alone past the tapping term.",
};

const input =
  "w-full min-w-0 rounded bg-base-300 px-2 py-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary";
const divider =
  "border-[color:color-mix(in_srgb,currentColor_12%,transparent)]";

const Row = ({
  label,
  help,
  problem,
  children,
}: {
  label: string;
  help: ReactNode;
  problem?: string;
  children: (props: {
    id: string;
    "aria-describedby": string;
    "aria-invalid": boolean;
  }) => ReactNode;
}) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      {children({
        id,
        "aria-describedby": `${id}-help`,
        "aria-invalid": !!problem,
      })}
      <p id={`${id}-help`} className="text-[0.75rem] leading-4 opacity-70">
        {help}
      </p>
      {problem && (
        <p role="alert" className="text-[0.75rem] leading-4 text-red-600">
          {problem}
        </p>
      )}
    </div>
  );
};

const text = (n: number | undefined) => (n === undefined ? "" : `${n}`);

const parse = (value: string) =>
  value.trim() === ""
    ? undefined
    : /^-?\d+$/.test(value.trim())
      ? Number(value)
      : NaN;

export const HoldTapModal = (props: HoldTapModalProps) => {
  const { source, file, keys, onClose } = props;
  const dialog = useModalRef(true);
  const titleId = useId();
  const behavior = props.kind === "behavior" ? props : undefined;
  const defaults =
    props.kind === "reconfiguration"
      ? PREDEFINED_HOLD_TAPS[props.behavior]
      : undefined;

  const [initial] = useState<Partial<HoldTapValues>>(() => ({
    ...props.initial,
  }));
  const [form, setForm] = useState(() => ({
    label: initial.label ?? "",
    name: initial.name ?? "",
    displayName: initial.displayName ?? "",
    hold: initial.hold ?? "&kp",
    tap: initial.tap ?? "&kp",
    flavor: initial.flavor ?? "",
    tappingTermMs: text(initial.tappingTermMs),
    quickTapMs: text(initial.quickTapMs),
    requirePriorIdleMs: text(initial.requirePriorIdleMs),
    positions: initial.positions ?? [],
    flags: initial.flags ?? [],
  }));
  const [attempted, setAttempted] = useState(false);
  const [refused, setRefused] = useState<string[]>();

  const update = (changes: Partial<typeof form>) => {
    setRefused(undefined);
    setForm((f) => ({ ...f, ...changes }));
  };

  const settings: HoldTapSettings = {
    flavor: form.flavor || undefined,
    tappingTermMs: parse(form.tappingTermMs),
    quickTapMs: parse(form.quickTapMs),
    requirePriorIdleMs: parse(form.requirePriorIdleMs),
    positions: form.positions.length ? form.positions : undefined,
    flags: form.flags,
  };
  const values: HoldTapValues = {
    ...settings,
    label: form.label.trim(),
    name: form.name.trim(),
    displayName: form.displayName || undefined,
    hold: form.hold,
    tap: form.tap,
  };

  const nothing =
    !behavior &&
    !props.initial &&
    Object.values(settings).every(
      (v) => v === undefined || (Array.isArray(v) && !v.length),
    );
  const problems: Problems = behavior
    ? problemsOf(source, values, behavior.current)
    : settingsProblems(
        source,
        settings,
        props.initial as HoldTapSettings | undefined,
      );
  const valid = !Object.keys(problems).length && !nothing;
  /** A field left empty is only faulted once saving was tried. */
  const problem = (field: keyof typeof problems & keyof typeof form) =>
    attempted || String(form[field]) !== "" ? problems[field] : undefined;

  const close = () => dialog.current?.close();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAttempted(true);
    if (!valid) return;
    try {
      if (props.kind === "behavior") props.save(values);
      else props.save(settings);
      close();
    } catch (error) {
      setRefused(problemsOfError(error));
    }
  };

  const choices = bindingChoices(file).filter((c) => c !== `&${values.label}`);
  const binding = (field: "hold" | "tap", label: string, help: string) => (
    <Row label={label} help={help} problem={problems[field]}>
      {(a) => (
        <select
          {...a}
          className={input}
          value={form[field]}
          onChange={(e) => update({ [field]: e.target.value })}
        >
          {[...new Set([...choices, form[field]])].map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      )}
    </Row>
  );

  const number = (
    field: "tappingTermMs" | "quickTapMs" | "requirePriorIdleMs",
    label: string,
    placeholder: string,
    help: string,
  ) => (
    <Row label={label} help={help} problem={problem(field)}>
      {(a) => (
        <input
          {...a}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          className={input}
          placeholder={placeholder}
          value={form[field]}
          onChange={(e) => update({ [field]: e.target.value })}
        />
      )}
    </Row>
  );

  const string = (
    field: "label" | "name" | "displayName",
    label: string,
    placeholder: string,
    help: ReactNode,
  ) => (
    <Row label={label} help={help} problem={problem(field)}>
      {(a) => (
        <input
          {...a}
          type="text"
          spellCheck={false}
          autoComplete="off"
          className={input}
          placeholder={placeholder}
          value={form[field]}
          onChange={(e) => update({ [field]: e.target.value })}
        />
      )}
    </Row>
  );

  const renamed = behavior?.current && values.name !== behavior.current;
  const termDefault = defaults?.tappingTermMs;

  return (
    <GenericModal
      ref={dialog}
      onClose={onClose}
      labelledBy={titleId}
      className={`!p-0 border ${divider} w-[25rem] max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-1rem)] overflow-x-hidden overflow-y-auto`}
    >
      <form onSubmit={submit} noValidate className="flex flex-col">
        <div className="flex flex-col gap-3 p-4">
          <h2 id={titleId} className="text-lg">
            {props.title}
          </h2>
          {behavior && (
            <>
              {string(
                "label",
                "Label",
                "hm",
                "How the keymap refers to it, as in &label.",
              )}
              {string(
                "name",
                "Node name",
                "home_row_mod",
                "Identifies the behavior to the firmware and to ZMK Studio.",
              )}
              {renamed && (
                <p role="status" className="text-[0.75rem] text-amber-600">
                  ZMK Studio knows a behavior by its node name. After flashing,
                  keys saved on the keyboard from Studio with the old name will
                  no longer find it and have to be assigned again.
                </p>
              )}
              {string(
                "displayName",
                "Display name (optional)",
                values.name && `Default: ${values.name}`,
                "Name shown when choosing a behavior; the node name if empty.",
              )}
              {binding("hold", "Hold", "What holding the key does.")}
              {binding("tap", "Tap", "What tapping the key does.")}
              <p className="text-[0.75rem] opacity-70">
                #binding-cells is always 2: a key using it gives one value for
                hold and one for tap.
              </p>
              <hr className={divider} />
            </>
          )}
          <Row
            label="Flavor"
            help={
              FLAVOR_HELP[
                (form.flavor ||
                  defaults?.flavor ||
                  "hold-preferred") as (typeof FLAVORS)[number]
              ] ?? "How other keys decide between hold and tap."
            }
            problem={problems.flavor}
          >
            {(a) => (
              <select
                {...a}
                className={input}
                value={form.flavor}
                onChange={(e) => update({ flavor: e.target.value })}
              >
                <option value="">
                  Default ({defaults?.flavor ?? "hold-preferred"})
                </option>
                {[
                  ...new Set([
                    ...FLAVORS,
                    ...(form.flavor ? [form.flavor] : []),
                  ]),
                ].map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
          </Row>
          {number(
            "tappingTermMs",
            "tapping-term-ms",
            termDefault ? `Default: ${termDefault}` : "Required, such as 200",
            "How long a key has to be down to count as held.",
          )}
          {number(
            "quickTapMs",
            "quick-tap-ms",
            "Default: -1 (off)",
            "Pressing again this soon after a tap taps again, so it can repeat.",
          )}
          {number(
            "requirePriorIdleMs",
            "require-prior-idle-ms",
            "Default: -1 (off)",
            "Taps if another key was pressed this recently, as when typing fast.",
          )}
          <fieldset className="flex flex-col gap-1">
            <legend className="font-semibold">
              hold-trigger-key-positions
            </legend>
            <p className="text-[0.75rem] leading-4 opacity-70">
              Keys that may turn this into a hold; any other key pressed during
              the term makes it a tap. None selected means every key.
            </p>
            <PositionPicker
              keys={keys}
              selected={form.positions}
              onChange={(positions) => update({ positions })}
            />
            {problems.positions && (
              <p role="alert" className="text-[0.75rem] text-red-600">
                {problems.positions}
              </p>
            )}
          </fieldset>
          {FLAGS.map((flag) => (
            <label key={flag} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1 accent-primary"
                checked={form.flags.includes(flag)}
                onChange={(e) =>
                  update({
                    flags: FLAGS.filter((f) =>
                      f === flag ? e.target.checked : form.flags.includes(f),
                    ),
                  })
                }
              />
              <span>
                <span className="block font-semibold">{flag}</span>
                <span className="block text-[0.75rem] leading-4 opacity-70">
                  {FLAG_HELP[flag]}
                </span>
              </span>
            </label>
          ))}
        </div>
        <div
          className={`sticky bottom-0 flex flex-col gap-2 border-t ${divider} bg-base-100 p-3`}
        >
          {refused && (
            <p role="alert" className="text-red-600">
              {refused.join(" ")}
            </p>
          )}
          {nothing && attempted && (
            <p role="alert" className="text-red-600">
              Set at least one value.
            </p>
          )}
          <div className="flex justify-center gap-4">
            <button
              type="submit"
              disabled={attempted && !valid}
              className="px-4 py-1.5 rounded bg-primary text-primary-content disabled:opacity-40"
            >
              Add to draft
            </button>
            <button
              type="button"
              onClick={close}
              className="px-4 py-1.5 rounded bg-base-300 hover:bg-base-200"
            >
              Cancel
            </button>
          </div>
        </div>
      </form>
    </GenericModal>
  );
};
