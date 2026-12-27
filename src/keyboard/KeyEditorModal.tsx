import { MouseEvent, ReactNode, useMemo, useState } from "react";
import { ArrowRight, X } from "lucide-react";
import type { GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import type {
  BehaviorBinding,
  Layer,
  PhysicalLayout,
} from "@zmkfirmware/zmk-studio-ts-client/keymap";

import { ChoiceList } from "../behaviors/ChoiceList";
import {
  baseUsage,
  changeBehavior,
  MODIFIERS,
  modsOf,
  parameterFields,
  setParam,
  validateBinding,
  withMods,
  type ParamField,
  type ParamName,
} from "../behaviors/draft";
import { optionLabel, usageOptions, type Option } from "../behaviors/options";
import { GenericModal } from "../GenericModal";
import { useModalRef } from "../misc/useModalRef";
import { describeBinding } from "./BindingLabel";
import { Key } from "./Key";
import { MiniKeyboard } from "./MiniKeyboard";

export interface KeyEditorModalProps {
  binding: BehaviorBinding;
  behaviors: Record<number, GetBehaviorDetailsResponse>;
  layers: Layer[];
  layout: PhysicalLayout;
  keyPosition: number;
  onApply: (binding: BehaviorBinding) => void;
  onClose: () => void;
}

type Editing = "behavior" | ParamName;

function optionsFor(field: ParamField, layers: Layer[]): Option[] {
  return field.values.flatMap((v): Option[] => {
    if (v.hidUsage) {
      return usageOptions(v.hidUsage.keyboardMax, v.hidUsage.consumerMax);
    }
    if (v.layerId) {
      return layers.map(({ id, name }, index) => ({
        value: id,
        short: `${index}`,
        long: name || `Layer ${index}`,
      }));
    }
    return v.constant === undefined
      ? []
      : [{ value: v.constant, short: v.name }];
  });
}

// Kept stable while typing in the search field, as the usage list is long.
function useFieldOptions(
  fields: ParamField[],
  param: ParamName,
  layers: Layer[],
) {
  const field = fields.find((f) => f.param === param);
  const values = JSON.stringify(field?.values);
  return useMemo(
    () => (field ? optionsFor(field, layers) : []),
    // The field is a new object on every render, unlike what it holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [values, layers],
  );
}

/** What a field shows for its current value. */
function fieldText(
  field: ParamField,
  options: Option[],
  value: number,
): string {
  const hid = field.values.some((v) => v.hidUsage);
  const option = options.find(
    (o) => o.value === (hid ? baseUsage(value) : value),
  );
  if (option) return optionLabel(option, hid ? modsOf(value) : 0);

  const inRange = field.values.some((v) => v.range) && !Number.isNaN(value);
  return inRange ? `${value}` : "Choose...";
}

const Field = ({
  label,
  text,
  active,
  onClick,
}: {
  label: string;
  text: string;
  active: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    aria-label={`${label}: ${text}`}
    aria-expanded={active}
    onClick={onClick}
    className={`min-w-0 truncate px-2 py-1 text-left rounded-t border-b-2 border-dotted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
      active
        ? "bg-primary text-primary-content border-primary-content"
        : "border-[color:color-mix(in_srgb,currentColor_35%,transparent)] hover:bg-base-300"
    }`}
  >
    {text}
  </button>
);

const Panel = ({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) => (
  <section
    aria-label={title}
    className="flex flex-col gap-3 p-4 md:px-6 min-w-0 md:w-[23rem] border-t md:border-t-0 md:border-l border-[color:color-mix(in_srgb,currentColor_12%,transparent)]"
  >
    <div className="flex items-center justify-between">
      <h3 className="font-semibold">{title}</h3>
      <button
        type="button"
        aria-label="Close list"
        onClick={onClose}
        className="p-1 rounded hover:bg-base-300"
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
    {children}
  </section>
);

export const KeyEditorModal = ({
  binding,
  behaviors,
  layers,
  layout,
  keyPosition,
  onApply,
  onClose,
}: KeyEditorModalProps) => {
  const dialog = useModalRef(true);
  const [draft, setDraft] = useState(binding);
  const [editing, setEditing] = useState<Editing>();

  const layerIds = layers.map((l) => l.id);
  const behavior = behaviors[draft.behaviorId];
  const fields = parameterFields(behavior, layerIds, draft);
  const field = fields.find((f) => f.param === editing);
  const preview = describeBinding(draft, behavior, layers);
  const valid = validateBinding(behavior, layerIds, draft);

  const behaviorOptions = useMemo(
    () =>
      Object.values(behaviors)
        .map((b) => ({ value: b.id, short: b.displayName }))
        .sort((a, b) => a.short.localeCompare(b.short)),
    [behaviors],
  );
  const options1 = useFieldOptions(fields, "param1", layers);
  const options2 = useFieldOptions(fields, "param2", layers);
  const optionsOf = (f: ParamField) =>
    f.param === "param1" ? options1 : options2;

  const close = () => dialog.current?.close();

  const apply = () => {
    if (
      draft.behaviorId !== binding.behaviorId ||
      draft.param1 !== binding.param1 ||
      draft.param2 !== binding.param2
    ) {
      onApply(draft);
    }
    close();
  };

  // A click on the backdrop targets the dialog itself, outside its box.
  const closeOnBackdrop = (e: MouseEvent) => {
    const box = dialog.current?.getBoundingClientRect();
    if (
      e.target === dialog.current &&
      box &&
      (e.clientX < box.left ||
        e.clientX > box.right ||
        e.clientY < box.top ||
        e.clientY > box.bottom)
    ) {
      // Or the press would take the focus that closing gives back.
      e.preventDefault();
      close();
    }
  };

  const closePanel = () => {
    // Its field gets the focus back, as what had it is going away.
    dialog.current
      ?.querySelector<HTMLElement>('button[aria-expanded="true"]')
      ?.focus();
    setEditing(undefined);
  };

  const toggle = (target: Editing) =>
    setEditing(editing === target ? undefined : target);

  const set = (param: ParamName, value: number) =>
    setDraft((d) => setParam(behavior, layerIds, d, param, value));

  const panel = () => {
    if (editing === "behavior") {
      return (
        <Panel title="Behavior" onClose={closePanel}>
          <ChoiceList
            key="behavior"
            label="Behavior"
            options={behaviorOptions}
            value={draft.behaviorId}
            onChoose={(id) =>
              setDraft((d) =>
                changeBehavior(
                  behaviors[d.behaviorId],
                  behaviors[id],
                  layerIds,
                  d,
                ),
              )
            }
          />
        </Panel>
      );
    }
    if (!field) return null;

    const value = draft[field.param];
    const hid = field.values.some((v) => v.hidUsage);
    const range = field.values.find((v) => v.range)?.range;
    const options = optionsOf(field);

    return (
      <Panel title={field.label} onClose={closePanel}>
        {hid && (
          <fieldset
            className="grid grid-cols-4 gap-1 text-[0.75rem]"
            disabled={!baseUsage(value)}
          >
            <legend className="mb-1 font-semibold">Modifiers</legend>
            {MODIFIERS.map(({ label, flag }) => (
              <label
                key={flag}
                className="flex items-center gap-1 p-1 rounded bg-base-300 whitespace-nowrap"
              >
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={!!(modsOf(value) & flag)}
                  onChange={() =>
                    set(field.param, withMods(value, modsOf(value) ^ flag))
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        {range && (
          <label className="flex flex-col gap-1">
            {`${field.label} (${range.min} to ${range.max})`}
            <input
              key={field.param}
              autoFocus
              type="number"
              className="p-2 rounded bg-base-300"
              min={range.min}
              max={range.max}
              value={Number.isNaN(value) ? "" : value}
              onChange={(e) => {
                const n = e.target.valueAsNumber;
                set(field.param, Number.isInteger(n) ? n : NaN);
              }}
            />
          </label>
        )}
        {options.length > 0 && (
          <ChoiceList
            key={field.param}
            label={field.label}
            options={options}
            value={hid ? baseUsage(value) : value}
            onChoose={(chosen) =>
              set(field.param, hid ? withMods(chosen, modsOf(value)) : chosen)
            }
          />
        )}
      </Panel>
    );
  };

  const behaviorName = behavior?.displayName ?? "Unknown";

  return (
    <GenericModal
      ref={dialog}
      onClose={onClose}
      onMouseDown={closeOnBackdrop}
      labelledBy="key-editor-title"
      className="!p-0 border border-[color:color-mix(in_srgb,currentColor_12%,transparent)] w-[calc(100vw-1rem)] md:w-fit max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-1rem)] overflow-x-hidden overflow-y-auto"
    >
      <div className="flex flex-col md:flex-row">
        <div className="flex flex-col gap-4 p-4 min-w-0 md:w-[24rem]">
          <h2 id="key-editor-title" className="sr-only">
            Edit key
          </h2>
          <div className="flex items-center justify-center gap-4 pb-4 border-b border-[color:color-mix(in_srgb,currentColor_12%,transparent)]">
            <MiniKeyboard layout={layout} position={keyPosition} />
            <ArrowRight aria-hidden className="size-5 shrink-0" />
            <div
              aria-label="Preview"
              className="shrink-0 size-[108px] flex items-center justify-center pointer-events-none"
            >
              <div className="scale-150">
                <Key
                  preview
                  oneU={48}
                  width={1.5}
                  height={1.5}
                  header={preview.header}
                >
                  {preview.children}
                </Key>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-semibold">Behavior</span>
            <Field
              label="Behavior"
              text={behaviorName}
              active={editing === "behavior"}
              onClick={() => toggle("behavior")}
            />
          </div>
          {fields.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="font-semibold">Parameters</span>
              {fields.map((f) => (
                <div key={f.param} className="flex items-center gap-3 pl-4">
                  <span className="shrink-0">{f.label}</span>
                  <Field
                    label={f.label}
                    text={fieldText(f, optionsOf(f), draft[f.param])}
                    active={editing === f.param}
                    onClick={() => toggle(f.param)}
                  />
                </div>
              ))}
            </div>
          )}
          <div className="flex justify-center gap-4 mt-auto pt-2">
            <button
              type="button"
              disabled={!valid}
              onClick={apply}
              className="px-4 py-1.5 rounded bg-primary text-primary-content disabled:opacity-40"
            >
              Apply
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
        {panel()}
      </div>
    </GenericModal>
  );
};
