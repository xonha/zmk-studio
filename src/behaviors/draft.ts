import type {
  BehaviorParameterValueDescription,
  GetBehaviorDetailsResponse,
} from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import type { BehaviorBinding } from "@zmkfirmware/zmk-studio-ts-client/keymap";

import { functionKind, isHoldTap, type FunctionKind } from "./holdTap";
import { validateValue } from "./parameters";

// The key editor changes a copy of a binding, which these functions keep
// consistent until it is applied.

export type ParamName = "param1" | "param2";

export interface ParamField {
  param: ParamName;
  label: string;
  values: BehaviorParameterValueDescription[];
}

/** The implicit modifiers of a HID usage, from the lowest bit of its top byte. */
export const MODIFIERS = [
  "L Ctrl",
  "L Shift",
  "L Alt",
  "L GUI",
  "R Ctrl",
  "R Shift",
  "R Alt",
  "R GUI",
].map((label, bit) => ({ label, flag: 1 << bit }));

export const baseUsage = (value: number) => value & 0x00ffffff;
export const modsOf = (value: number) => value >>> 24;
// Unsigned, as R GUI is the top bit of a 32 bit value.
export const withMods = (value: number, mods: number) =>
  ((mods << 24) | baseUsage(value)) >>> 0;

// The set of parameters that goes with a first parameter. With a single set
// there is nothing to choose, even while the first is still to be picked.
const paramSet = (
  behavior: GetBehaviorDetailsResponse | undefined,
  layerIds: number[],
  param1: number,
) =>
  behavior?.metadata.length === 1
    ? behavior.metadata[0]
    : behavior?.metadata.find((s) => validateValue(layerIds, param1, s.param1));

export function validateBinding(
  behavior: GetBehaviorDetailsResponse | undefined,
  layerIds: number[],
  { param1, param2 }: BehaviorBinding,
): boolean {
  if (!behavior) return false;

  if (
    param1 === 0 &&
    behavior.metadata.every((s) => !s.param1 || s.param1.length === 0)
  ) {
    return true;
  }

  // Validity still needs the first parameter to belong to the set.
  const set = behavior.metadata.find((s) =>
    validateValue(layerIds, param1, s.param1),
  );
  return !!set && validateValue(layerIds, param2, set.param2);
}

/** The parameters to ask for, which depend on the value of the first. */
export function parameterFields(
  behavior: GetBehaviorDetailsResponse | undefined,
  layerIds: number[],
  binding: BehaviorBinding,
): ParamField[] {
  if (!behavior) return [];

  const holdTap = isHoldTap(behavior.metadata);
  const field = (
    param: ParamName,
    all: BehaviorParameterValueDescription[],
  ): ParamField[] => {
    const values = all.filter(
      (v, i) =>
        !v.nil &&
        (v.constant === undefined ||
          all.findIndex((o) => o.constant === v.constant) === i),
    );
    if (values.length === 0) return [];

    let label = values[0].name;
    if (holdTap) {
      const layer = functionKind(values) === "layer";
      label = param === "param2" ? "Tap" : layer ? "Hold layer" : "Hold";
    } else if (values[0].constant !== undefined) {
      // Constants are named one by one, not as a parameter.
      label = param === "param1" ? "Command" : "Value";
    }

    return [{ param, label, values }];
  };

  return [
    ...field(
      "param1",
      behavior.metadata.flatMap((s) => s.param1),
    ),
    ...field(
      "param2",
      paramSet(behavior, layerIds, binding.param1)?.param2 ?? [],
    ),
  ];
}

export function setParam(
  behavior: GetBehaviorDetailsResponse | undefined,
  layerIds: number[],
  binding: BehaviorBinding,
  param: ParamName,
  value: number,
): BehaviorBinding {
  const next = { ...binding, [param]: value };
  if (param === "param1") {
    const set = paramSet(behavior, layerIds, next.param1);
    if (!set || !validateValue(layerIds, next.param2, set.param2)) {
      next.param2 = 0;
    }
  }
  return next;
}

interface Assigned {
  kind: FunctionKind;
  value: number;
}

/**
 * Switches behavior. Parameters are reset, except for the key or layer that
 * still means the same: a tapped key stays tapped, a held layer stays held.
 */
export function changeBehavior(
  from: GetBehaviorDetailsResponse | undefined,
  to: GetBehaviorDetailsResponse,
  layerIds: number[],
  binding: BehaviorBinding,
): BehaviorBinding {
  if (to.id === binding.behaviorId) return binding;

  const oldSet = paramSet(from, layerIds, binding.param1);
  const assigned = (
    values: BehaviorParameterValueDescription[] | undefined,
    value: number,
  ): Assigned | undefined => {
    const kind = functionKind(values);
    return kind && validateValue(layerIds, value, values)
      ? { kind, value }
      : undefined;
  };
  const first = assigned(oldSet?.param1, binding.param1);

  let tap: Assigned | undefined;
  let hold: Assigned | undefined;
  if (from && isHoldTap(from.metadata)) {
    hold = first;
    tap = assigned(oldSet?.param2, binding.param2);
  } else if (first?.kind === "key") {
    tap = first;
  } else {
    hold = first;
  }

  const keep = (
    values: BehaviorParameterValueDescription[] | undefined,
    candidates: (Assigned | undefined)[],
  ) => {
    const kind = functionKind(values);
    const found = candidates.find(
      (c) => c?.kind === kind && validateValue(layerIds, c?.value, values),
    );
    return found?.value ?? 0;
  };

  const set = to.metadata.length === 1 ? to.metadata[0] : undefined;
  const holdTap = isHoldTap(to.metadata);

  return {
    behaviorId: to.id,
    param1: keep(set?.param1, holdTap ? [hold] : [tap, hold]),
    param2: holdTap ? keep(set?.param2, [tap]) : 0,
  };
}
