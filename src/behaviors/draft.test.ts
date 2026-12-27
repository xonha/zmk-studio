import { describe, expect, it } from "vitest";
import type {
  BehaviorBindingParametersSet,
  GetBehaviorDetailsResponse,
} from "@zmkfirmware/zmk-studio-ts-client/behaviors";

import {
  baseUsage,
  changeBehavior,
  modsOf,
  parameterFields,
  setParam,
  validateBinding,
  withMods,
} from "./draft";

const key = { name: "Key", hidUsage: { keyboardMax: 231, consumerMax: 1000 } };
const layer = { name: "Layer", layerId: {} };

let nextId = 1;
const behavior = (
  displayName: string,
  ...metadata: BehaviorBindingParametersSet[]
): GetBehaviorDetailsResponse => ({ id: nextId++, displayName, metadata });

const kp = behavior("Key Press", { param1: [key], param2: [] });
const mt = behavior("Mod-Tap", { param1: [key], param2: [key] });
const lt = behavior("Layer-Tap", { param1: [layer], param2: [key] });
const mo = behavior("Momentary Layer", { param1: [layer], param2: [] });
const none = behavior("None");
const bt = behavior(
  "Bluetooth",
  {
    param1: [
      { name: "Clear", constant: 0 },
      { name: "Next", constant: 1 },
    ],
    param2: [],
  },
  {
    param1: [{ name: "Select", constant: 3 }],
    param2: [{ name: "Profile", range: { min: 0, max: 4 } }],
  },
);

const layers = [0, 7];
const Q = 0x070014;
const SHIFT = 0x0700e1;
const bind = (b: GetBehaviorDetailsResponse, param1 = 0, param2 = 0) => ({
  behaviorId: b.id,
  param1,
  param2,
});

describe("modifiers", () => {
  it("keeps R GUI, the top bit, unsigned", () => {
    const value = withMods(Q, 0x80);
    expect(value).toBe(0x80070014);
    expect(modsOf(value)).toBe(0x80);
    expect(baseUsage(value)).toBe(Q);
    expect(withMods(value, 0)).toBe(Q);
  });

  it("replaces the previous modifiers", () => {
    expect(withMods(withMods(Q, 0x81), 0x02)).toBe(0x02070014);
  });
});

describe("validateBinding", () => {
  it("requires every parameter the behavior takes", () => {
    expect(validateBinding(kp, layers, bind(kp, Q))).toBe(true);
    expect(validateBinding(kp, layers, bind(kp))).toBe(false);
    expect(validateBinding(mt, layers, bind(mt, 0, Q))).toBe(false);
    expect(validateBinding(mt, layers, bind(mt, SHIFT, Q))).toBe(true);
    expect(validateBinding(none, layers, bind(none))).toBe(true);
    expect(validateBinding(undefined, layers, bind(kp, Q))).toBe(false);
  });

  it("checks layers and ranges", () => {
    expect(validateBinding(mo, layers, bind(mo, 7))).toBe(true);
    expect(validateBinding(mo, layers, bind(mo, 3))).toBe(false);
    expect(validateBinding(bt, layers, bind(bt, 3, 4))).toBe(true);
    expect(validateBinding(bt, layers, bind(bt, 3, 5))).toBe(false);
    expect(validateBinding(bt, layers, bind(bt, 3, NaN))).toBe(false);
  });
});

describe("parameterFields", () => {
  const labels = (b: GetBehaviorDetailsResponse, param1 = 0) =>
    parameterFields(b, layers, bind(b, param1)).map((f) => f.label);

  it("names the two functions of a hold-tap", () => {
    expect(labels(mt)).toEqual(["Hold", "Tap"]);
    expect(labels(lt)).toEqual(["Hold layer", "Tap"]);
  });

  it("uses the metadata name otherwise", () => {
    expect(labels(kp)).toEqual(["Key"]);
    expect(labels(none)).toEqual([]);
  });

  it("asks for a second parameter only when the first takes one", () => {
    expect(labels(bt, 1)).toEqual(["Command"]);
    expect(labels(bt, 3)).toEqual(["Command", "Profile"]);
  });
});

describe("setParam", () => {
  it("drops a second parameter the first no longer takes", () => {
    expect(setParam(bt, layers, bind(bt, 3, 2), "param1", 1).param2).toBe(0);
  });

  it("keeps a second parameter that is still valid", () => {
    expect(setParam(lt, layers, bind(lt, 0, Q), "param1", 7).param2).toBe(Q);
  });
});

describe("changeBehavior", () => {
  const change = (
    from: GetBehaviorDetailsResponse,
    to: GetBehaviorDetailsResponse,
    param1 = 0,
    param2 = 0,
  ) => changeBehavior(from, to, layers, bind(from, param1, param2));

  it("moves a pressed key to the tap, and back", () => {
    expect(change(kp, mt, Q)).toEqual(bind(mt, 0, Q));
    expect(change(kp, lt, Q)).toEqual(bind(lt, 0, Q));
    expect(change(mt, kp, SHIFT, Q)).toEqual(bind(kp, Q));
  });

  it("keeps the layer that is held", () => {
    expect(change(mo, lt, 7)).toEqual(bind(lt, 7, 0));
    expect(change(lt, mo, 7, Q)).toEqual(bind(mo, 7));
  });

  it("does not carry a value to a parameter of another kind", () => {
    expect(change(lt, mt, 7, Q)).toEqual(bind(mt, 0, Q));
    expect(change(bt, kp, 3, 2)).toEqual(bind(kp));
    expect(change(kp, bt, Q)).toEqual(bind(bt));
  });

  it("keeps the tap while the hold is still to be chosen", () => {
    const draft = change(kp, mt, Q);
    expect(parameterFields(mt, layers, draft)).toHaveLength(2);
    expect(validateBinding(mt, layers, draft)).toBe(false);
    expect(changeBehavior(mt, kp, layers, draft)).toEqual(bind(kp, Q));
  });

  it("changes nothing for the same behavior", () => {
    expect(change(mt, mt, SHIFT, Q)).toEqual(bind(mt, SHIFT, Q));
  });
});
