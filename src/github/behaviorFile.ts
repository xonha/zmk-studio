// Reads and edits the behaviors of a .keymap (devicetree source). Every edit
// splices the source, so that all it does not mean to change stays as it was,
// and is checked by reading the result back.

import { ConversionError } from "./errors";
import {
  cellTokens,
  Node,
  parseKeymap,
  Property,
  Statement,
  stringValue,
  stripComments,
  walk,
} from "./keymapParser";
import { BUILTIN_BEHAVIORS } from "./zmkBehaviors";

export const HOLD_TAP = "zmk,behavior-hold-tap";

/** ZMK v0.3, app/dts/bindings/behaviors/zmk,behavior-hold-tap.yaml. */
export const FLAVORS = [
  "hold-preferred",
  "balanced",
  "tap-preferred",
  "tap-unless-interrupted",
] as const;

export const FLAGS = [
  "hold-trigger-on-release",
  "hold-while-undecided",
  "hold-while-undecided-linger",
  "retro-tap",
] as const;
export type Flag = (typeof FLAGS)[number];

/** The optional settings; `undefined` leaves a property out of the file. */
export interface HoldTapSettings {
  flavor?: string;
  tappingTermMs?: number;
  quickTapMs?: number;
  requirePriorIdleMs?: number;
  /** hold-trigger-key-positions */
  positions?: number[];
  flags: Flag[];
}

export interface HoldTapValues extends HoldTapSettings {
  label: string;
  /** Node name. */
  name: string;
  displayName?: string;
  /** `&kp` and the like. */
  hold: string;
  tap: string;
}

/** Behaviors of ZMK v0.3 as `label node-name compatible`. */
const PREDEFINED = new Map(
  `bl bcklight backlight
bt bluetooth bluetooth
caps_word caps_word caps-word
ext_power extpower ext-power
gresc grave_escape mod-morph
kp key_press key-press
key_repeat key_repeat key-repeat
kt key_toggle key-toggle
lt layer_tap hold-tap
mt mod_tap hold-tap
mo momentary_layer momentary-layer
mkp mouse_key_press mouse-key-press
mmv mouse_move input-two-axis
msc mouse_scroll input-two-axis
none none none
out outputs outputs
sys_reset sysreset reset
bootloader bootload reset
rgb_ug rgb_ug rgb-underglow
soft_off z_so_off soft-off
sk sticky_key sticky-key
sl sticky_layer sticky-key
studio_unlock studio_unlock studio-unlock
to to_layer to-layer
tog toggle_layer toggle-layer
trans transparent transparent
macro_tap macro_tap macro-control-mode-tap
macro_press macro_press macro-control-mode-press
macro_release macro_release macro-control-mode-release
macro_tap_time macro_tap_time macro-control-tap-time
macro_wait_time macro_wait_time macro-control-wait-time
macro_pause_for_release macro_pause_for_release macro-pause-for-release
macro_param_1to1 macro_param_1to1 macro-param-1to1
macro_param_1to2 macro_param_1to2 macro-param-1to2
macro_param_2to1 macro_param_2to1 macro-param-2to1
macro_param_2to2 macro_param_2to2 macro-param-2to2`
    .split("\n")
    .map((line) => {
      const [label, name, kind] = line.split(" ");
      const prefix = kind.startsWith("macro") ? "zmk," : "zmk,behavior-";
      return [label, { name, compatible: prefix + kind }] as const;
    }),
);

/** The predefined hold-taps, with what app/dts/behaviors sets on them. */
export const PREDEFINED_HOLD_TAPS = {
  mt: { title: "Mod-Tap", flavor: "hold-preferred", tappingTermMs: 200 },
  lt: { title: "Layer-Tap", flavor: "tap-preferred", tappingTermMs: 200 },
} as const;
export type PredefinedHoldTap = keyof typeof PREDEFINED_HOLD_TAPS;

export const isPredefinedHoldTap = (ref: string): ref is PredefinedHoldTap =>
  Object.prototype.hasOwnProperty.call(PREDEFINED_HOLD_TAPS, ref);

export interface CustomBehavior {
  name: string;
  label?: string;
  displayName?: string;
  compatible: string;
  /** Where the file refers to it, comments aside. */
  uses: string[];
  /** Set for a hold-tap that can be edited. */
  values?: HoldTapValues;
  /** Why it cannot be edited. */
  readOnly?: string;
  /** Its source text, which an edit expects to still find. */
  source: string;
}

export interface Reconfiguration {
  ref: string;
  compatible: string;
  values?: HoldTapSettings;
  readOnly?: string;
  source: string;
}

export interface BehaviorFile {
  custom: CustomBehavior[];
  reconfigurations: Reconfiguration[];
  /** Bindings in the first layer of the keymap. */
  keyCount: number;
}

export type Operation =
  | {
      kind: "add";
      values: HoldTapValues;
      /** The behavior this one is a copy of. */
      from?: { name: string; expect: string };
    }
  | { kind: "edit"; name: string; expect: string; values: HoldTapValues }
  | { kind: "delete"; name: string; expect: string }
  | {
      kind: "reconfigure";
      ref: string;
      /** The block being edited; absent when adding one. */
      expect?: string;
      values: HoldTapSettings;
    }
  | { kind: "unreconfigure"; ref: string; expect: string };

export type Field = keyof HoldTapValues;
export type Problems = Partial<Record<Field, string>>;

const fail = (problem: string) => new ConversionError([problem]);

const compatibleOf = (node: Node) =>
  node.properties
    .find((p) => p.name === "compatible")
    ?.value[0]?.text.replace(/"/g, "") ?? "";

const topNodes = (root: Node) => root.children.filter((n) => n.name === "/");

const containers = (root: Node, name: string) =>
  topNodes(root).flatMap((n) => n.children.filter((c) => c.name === name));

const behaviorNodes = (root: Node) =>
  containers(root, "behaviors").flatMap((n) => n.children);

const overrides = (root: Node) => root.children.filter((n) => n.isOverride);

/** The source with comments and strings blanked, offsets kept. */
const code = (source: string) =>
  stripComments(source).replace(/"(?:\\.|[^"\\\n])*"/g, (s) =>
    " ".repeat(s.length),
  );

/** Offsets of every `&label` in the file. */
function references(source: string, label: string): number[] {
  const pattern = new RegExp(`&${label}(?![\\w-])`, "g");
  return [...code(source).matchAll(pattern)].map((m) => m.index!);
}

const displayName = (node: Node) => {
  try {
    return stringValue(node, "display-name");
  } catch {
    return undefined;
  }
};

/** Says where the reference at `offset` is. */
function describeUse(source: string, root: Node, offset: number): string {
  const path = [root];
  for (;;) {
    const next = path[path.length - 1].children.find(
      (c) => c.start <= offset && offset < c.end,
    );
    if (!next) break;
    path.push(next);
  }
  const node = path[path.length - 1];
  const parent = path[path.length - 2];
  if (node === root) {
    const line = source.slice(source.lastIndexOf("\n", offset) + 1, offset);
    const define = line.match(/^\s*#\s*define\s+(\w+)/);
    return define ? `#define ${define[1]}` : "Outside any node";
  }
  if (node.isOverride) return `Override ${node.name}`;
  if (parent && compatibleOf(parent) === "zmk,keymap") {
    const layer = `Layer ${displayName(node) ?? node.name}`;
    const prop = node.properties.find(
      (p) => p.start <= offset && offset < p.end,
    );
    if (prop?.name !== "bindings") return `${layer}, ${prop?.name ?? "macro"}`;
    const before = cellTokens(prop).filter(
      (t) => t.start < offset && t.text.startsWith("&"),
    ).length;
    return `${layer}, key position ${before}`;
  }
  const kind =
    { behaviors: "Behavior", combos: "Combo", macros: "Macro" }[
      parent?.name ?? ""
    ] ?? "Node";
  return `${kind} ${node.label ?? node.name}`;
}

const INTEGER = /^(?:\d+|0x[\da-fA-F]+)$/;

function integer(text: string): number | undefined {
  const negative = text.match(/^\(-(\d+)\)$/);
  if (negative) return -Number(negative[1]);
  return INTEGER.test(text) ? Number(text) : undefined;
}

const words = (prop: Property) => prop.value.map((t) => t.text);

function cell(prop: Property): number {
  const [open, value, close, ...rest] = words(prop);
  const n = open === "<" && close === ">" ? integer(value) : undefined;
  if (n === undefined || rest.length) {
    throw fail(`${prop.name} is not a plain number`);
  }
  return n;
}

const PREPROCESSOR = /^[ \t]*#[ \t]*(include|define|undef)\b/m;

/** Throws unless every setting of the node can be read with certainty. */
function readSettings(source: string, node: Node): HoldTapSettings {
  if (PREPROCESSOR.test(stripComments(source).slice(node.start, node.end))) {
    throw fail("it has preprocessor lines inside");
  }
  if (node.children.length) throw fail("it has nodes inside");
  const settings: HoldTapSettings = { flags: [] };

  const seen = new Set<string>();
  const once = (name: string) => {
    if (seen.has(name)) throw fail(`${name} appears twice`);
    seen.add(name);
  };

  for (const other of node.others) {
    const [first, ...rest] = other.head.map((t) => t.text);
    if (rest.length || first.includes("(")) throw fail("it uses a macro");
    once(first);
    if ((FLAGS as readonly string[]).includes(first)) {
      settings.flags.push(first as Flag);
    }
  }

  for (const prop of node.properties) {
    once(prop.name);
    if (prop.name === "flavor") {
      settings.flavor = stringValue(node, "flavor");
    } else if (prop.name === "tapping-term-ms") {
      settings.tappingTermMs = cell(prop);
    } else if (prop.name === "quick-tap-ms") {
      settings.quickTapMs = cell(prop);
    } else if (prop.name === "require-prior-idle-ms") {
      settings.requirePriorIdleMs = cell(prop);
    } else if (prop.name === "hold-trigger-key-positions") {
      settings.positions = words(prop)
        .filter((w) => !["<", ">", ","].includes(w))
        .map((w) => {
          const n = integer(w);
          if (n === undefined) {
            throw fail(`${prop.name} uses something other than numbers`);
          }
          return n;
        });
    } else if (
      ["tapping_term_ms", "quick_tap_ms", "global-quick-tap"].includes(
        prop.name,
      )
    ) {
      throw fail(`it uses the deprecated property ${prop.name}`);
    } else if ((FLAGS as readonly string[]).includes(prop.name)) {
      throw fail(`${prop.name} has a value`);
    }
  }
  return settings;
}

function readHoldTap(source: string, node: Node): HoldTapValues {
  if (!node.label) throw fail("it has no label");
  const settings = readSettings(source, node);
  const bindings = node.properties.find((p) => p.name === "bindings");
  const refs = bindings ? cellTokens(bindings).map((t) => t.text) : [];
  if (refs.length !== 2 || refs.some((r) => !/^&\w+$/.test(r))) {
    throw fail("bindings is not two plain behaviors");
  }
  return {
    ...settings,
    label: node.label,
    name: node.name,
    displayName: stringValue(node, "display-name"),
    hold: refs[0],
    tap: refs[1],
  };
}

const reason = (error: unknown) => {
  if (error instanceof ConversionError) return error.problems.join("; ");
  throw error;
};

export function readBehaviors(source: string): BehaviorFile {
  const { root } = parseKeymap(source);
  const overridden = new Set(overrides(root).map((n) => n.name.slice(1)));

  const custom = behaviorNodes(root).map((node): CustomBehavior => {
    const found: CustomBehavior = {
      name: node.name,
      label: node.label,
      displayName: displayName(node),
      compatible: compatibleOf(node),
      uses: node.label
        ? references(source, node.label).map((at) =>
            describeUse(source, root, at),
          )
        : [],
      source: source.slice(node.start, node.end),
    };
    if (found.compatible !== HOLD_TAP) {
      found.readOnly = "Only hold-tap behaviors can be edited here";
    } else if (node.label && overridden.has(node.label)) {
      found.readOnly = `A top-level &${node.label} block also changes it`;
    } else if (
      behaviorNodes(root).filter((n) => n.name === node.name).length > 1
    ) {
      found.readOnly = "Two nodes share this name";
    } else {
      try {
        found.values = readHoldTap(source, node);
      } catch (error) {
        found.readOnly = reason(error);
      }
    }
    return found;
  });

  const customLabels = new Map(custom.map((c) => [c.label, c.compatible]));
  const reconfigurations = overrides(root).flatMap((node) => {
    const ref = node.name.slice(1);
    const compatible = PREDEFINED.get(ref)?.compatible ?? customLabels.get(ref);
    // Other overrides are of hardware nodes, not of behaviors.
    if (compatible === undefined) return [];
    const found: Reconfiguration = {
      ref,
      compatible,
      source: source.slice(node.start, node.end),
    };
    if (!isPredefinedHoldTap(ref)) {
      found.readOnly = PREDEFINED.has(ref)
        ? "Only hold-tap behaviors can be edited here"
        : "It changes a custom behavior";
    } else if (overrides(root).filter((n) => n.name === node.name).length > 1) {
      found.readOnly = `There is more than one &${ref} block`;
    } else {
      try {
        found.values = readSettings(source, node);
      } catch (error) {
        found.readOnly = reason(error);
      }
    }
    return [found];
  });

  const layer = [...walk(root)].find((n) => compatibleOf(n) === "zmk,keymap")
    ?.children[0];
  const bindings = layer?.properties.find((p) => p.name === "bindings");
  const keyCount = bindings
    ? cellTokens(bindings).filter((t) => t.text.startsWith("&")).length
    : 0;

  return { custom, reconfigurations, keyCount };
}

/** Behaviors a hold-tap can hold or tap: those taking at most one parameter. */
export function bindingChoices(file: BehaviorFile): string[] {
  const builtin = BUILTIN_BEHAVIORS.filter((b) => b.cells < 2).map(
    (b) => b.ref,
  );
  const custom = file.custom.flatMap((c) =>
    c.label && c.compatible !== HOLD_TAP ? [c.label] : [],
  );
  return [...builtin, ...custom].map((ref) => `&${ref}`);
}

/**
 * What is wrong with the values of a custom behavior. `current` is the node
 * being edited; what it already has is not questioned.
 */
export function problemsOf(
  source: string,
  values: HoldTapValues,
  current?: string,
): Problems {
  const { root } = parseKeymap(source);
  const old = behaviorNodes(root).find((n) => n.name === current);
  const before = old && readHoldTap(source, old);
  const changed = (field: Field) =>
    !before || String(before[field]) !== String(values[field]);

  const others = [...walk(root)].filter((n) => !old || n.start !== old.start);
  const problems: Problems = { ...settingsProblems(source, values, before) };

  const { label, name, displayName: shown, hold, tap } = values;
  if (changed("label")) {
    if (!/^[A-Za-z_]\w*$/.test(label)) {
      problems.label = "Use letters, digits and _, not starting with a digit";
    } else if (PREDEFINED.has(label)) {
      problems.label = `&${label} is a predefined behavior`;
    } else if (others.some((n) => n.label === label)) {
      problems.label = "Another node has this label";
    } else if (references(source, label).length) {
      problems.label = `The file already refers to &${label}`;
    }
  }
  if (changed("name")) {
    const taken = [
      ...behaviorNodes(root),
      ...containers(root, "macros").flatMap((n) => n.children),
    ].filter((n) => n.start !== old?.start);
    if (!/^[A-Za-z_][\w,.+-]*$/.test(name)) {
      problems.name = "Use letters, digits and _ . + - with no spaces";
    } else if ([...PREDEFINED.values()].some((p) => p.name === name)) {
      problems.name = "A predefined behavior has this name";
    } else if (taken.some((n) => n.name === name)) {
      problems.name = "Another behavior or macro has this name";
    }
  }
  if (changed("displayName") && shown !== undefined) {
    if (/["\\\n]/.test(shown)) {
      problems.displayName = "Quotes and backslashes are not allowed";
    } else if (
      BUILTIN_BEHAVIORS.some((b) => b.displayName === shown) ||
      others.some((n) => displayName(n) === shown)
    ) {
      problems.displayName = "Another behavior is shown with this name";
    }
  }
  for (const [field, ref] of [
    ["hold", hold],
    ["tap", tap],
  ] as const) {
    if (!changed(field)) continue;
    if (!/^&\w+$/.test(ref)) problems[field] = "Choose a behavior";
    else if (ref === `&${label}`) problems[field] = "It cannot use itself";
    else if (
      !PREDEFINED.has(ref.slice(1)) &&
      !others.some((n) => n.label === ref.slice(1))
    ) {
      problems[field] = `The file has no ${ref}`;
    }
  }
  if (values.tappingTermMs === undefined) {
    problems.tappingTermMs = "ZMK cannot build a hold-tap without it";
  }
  return problems;
}

export function settingsProblems(
  source: string,
  values: HoldTapSettings,
  before?: HoldTapSettings,
): Problems {
  const problems: Problems = {};
  const ranges = [
    ["tappingTermMs", 1],
    ["quickTapMs", -1],
    ["requirePriorIdleMs", -1],
  ] as const;
  for (const [field, min] of ranges) {
    const value = values[field];
    if (value === undefined || value === before?.[field]) continue;
    if (!Number.isInteger(value) || value < min || value > 65535) {
      problems[field] = `Enter a whole number from ${min} to 65535`;
    }
  }
  if (
    values.flavor !== undefined &&
    values.flavor !== before?.flavor &&
    !(FLAVORS as readonly string[]).includes(values.flavor)
  ) {
    problems.flavor = "Unknown flavor";
  }
  const count = readBehaviors(source).keyCount;
  const added = values.positions?.filter(
    (p) => !before?.positions?.includes(p),
  );
  if (added?.some((p) => !Number.isInteger(p) || p < 0 || p >= count)) {
    problems.positions = `The keymap has positions 0 to ${count - 1}`;
  }
  return problems;
}

interface Splice {
  start: number;
  end: number;
  text: string;
}

function splice(source: string, edits: Splice[]): string {
  return [...edits]
    .sort((a, b) => b.start - a.start)
    .reduce((s, e) => s.slice(0, e.start) + e.text + s.slice(e.end), source);
}

const lineStart = (source: string, at: number) =>
  source.lastIndexOf("\n", at - 1) + 1;

/** The offset of the line break ending the line of `at`, or the end. */
const lineEnd = (source: string, at: number) => {
  const found = source.indexOf("\n", at);
  return found < 0 ? source.length : found;
};

const indentOf = (source: string, at: number) =>
  source.slice(lineStart(source, at)).match(/^[ \t]*/)![0];

const blank = (text: string) => !text.trim();

const newlineOf = (source: string) => (source.includes("\r\n") ? "\r\n" : "\n");

const ownsLines = (source: string, { start, end }: Statement) =>
  blank(source.slice(lineStart(source, start), start)) &&
  blank(source.slice(end, lineEnd(source, end)));

function removeStatement(source: string, statement: Statement): Splice {
  let { start, end } = statement;
  if (ownsLines(source, statement)) {
    start = lineStart(source, start);
    end = lineEnd(source, end) + 1;
  } else {
    while (source[start - 1] === " " || source[start - 1] === "\t") start--;
  }
  return { start, end, text: "" };
}

/** Removes a node with its lines and one of the blank lines around it. */
function removeNode(source: string, node: Node): Splice {
  const edit = removeStatement(source, node);
  if (!ownsLines(source, node)) return edit;
  const previous = lineStart(source, edit.start - 1);
  if (edit.start > 0 && blank(source.slice(previous, edit.start))) {
    edit.start = previous;
  } else {
    const next = lineEnd(source, edit.end) + 1;
    if (blank(source.slice(edit.end, next))) edit.end = next;
  }
  return edit;
}

/** A property as `name` and the text of its value; a flag has no value. */
type Line = [name: string, value?: string];

const statementText = ([name, value]: Line) =>
  value === undefined ? `${name};` : `${name} = ${value};`;

const number = (n: number) => (n < 0 ? `<(${n})>` : `<${n}>`);

/** The text of each setting in the file, `null` for one that is left out. */
function settingLines(
  values: HoldTapSettings,
): [name: string, line: Line | null][] {
  const optional = <T>(
    name: string,
    value: T | undefined,
    text: (v: T) => string,
  ): [string, Line | null] => [
    name,
    value === undefined ? null : [name, text(value)],
  ];
  return [
    optional("flavor", values.flavor, (v) => `"${v}"`),
    optional("tapping-term-ms", values.tappingTermMs, number),
    optional("quick-tap-ms", values.quickTapMs, number),
    optional("require-prior-idle-ms", values.requirePriorIdleMs, number),
    optional(
      "hold-trigger-key-positions",
      values.positions?.length ? values.positions : undefined,
      (v) => `<${[...v].sort((a, b) => a - b).join(" ")}>`,
    ),
    ...FLAGS.map((flag): [string, Line | null] => [
      flag,
      values.flags.includes(flag) ? [flag] : null,
    ]),
  ];
}

const positionSet = (positions: number[] = []) =>
  [...positions].sort((a, b) => a - b).join();

const sameSettings = (a: HoldTapSettings, b: HoldTapSettings) =>
  a.flavor === b.flavor &&
  a.tappingTermMs === b.tappingTermMs &&
  a.quickTapMs === b.quickTapMs &&
  a.requirePriorIdleMs === b.requirePriorIdleMs &&
  positionSet(a.positions) === positionSet(b.positions) &&
  FLAGS.every((f) => a.flags.includes(f) === b.flags.includes(f));

const sameValues = (a: HoldTapValues, b: HoldTapValues) =>
  sameSettings(a, b) &&
  a.label === b.label &&
  a.name === b.name &&
  a.displayName === b.displayName &&
  a.hold === b.hold &&
  a.tap === b.tap;

/** Splices that add statements after the last one of a node. */
function insertLines(source: string, node: Node, lines: Line[]): Splice {
  const statements = [...node.properties, ...node.others];
  const open = source.indexOf("{", node.head[node.head.length - 1].end) + 1;
  const last = Math.max(open, ...statements.map((s) => s.end));
  const newline = newlineOf(source);

  if (!source.slice(node.start, node.close).includes("\n")) {
    const text = lines.map((l) => ` ${statementText(l)}`).join("");
    return { start: last, end: last, text };
  }
  const final = statements.find((s) => s.end === last);
  const indent = final
    ? indentOf(source, final.start)
    : `${indentOf(source, node.start)}    `;
  let at = lineEnd(source, last);
  // Not past the `}`.
  if (at > node.close) at = last;
  else if (source[at - 1] === "\r") at--;
  return {
    start: at,
    end: at,
    text: lines.map((l) => newline + indent + statementText(l)).join(""),
  };
}

/** Changes the settings of a node from `before` to `after`. */
function editSettings(
  source: string,
  node: Node,
  before: HoldTapSettings,
  after: HoldTapSettings,
  alsoAdded: Line[] = [],
): Splice[] {
  const edits: Splice[] = [];
  const added = [...alsoAdded];
  const old = new Map(settingLines(before));
  for (const [name, line] of settingLines(after)) {
    const was = old.get(name) ?? null;
    const same =
      name === "hold-trigger-key-positions"
        ? positionSet(before.positions) === positionSet(after.positions)
        : JSON.stringify(was) === JSON.stringify(line);
    if (same) continue;
    const prop = node.properties.find((p) => p.name === name);
    const statement = prop ?? node.others.find((o) => o.head[0].text === name);
    if (!line) {
      if (statement) edits.push(removeStatement(source, statement));
    } else if (prop && prop.value.length) {
      edits.push({
        start: prop.value[0].start,
        end: prop.value[prop.value.length - 1].end,
        text: line[1]!,
      });
    } else {
      added.push(line);
    }
  }
  if (added.length) edits.push(insertLines(source, node, added));
  return edits;
}

/** `node` is the only one an edit may change. */
function findCustom(source: string, name: string, expect: string): Node {
  const node = behaviorNodes(parseKeymap(source).root).find(
    (n) => n.name === name,
  );
  if (!node) throw fail(`the behavior "${name}" is no longer in the file`);
  if (source.slice(node.start, node.end) !== expect) {
    throw fail(`the behavior "${name}" was changed in the meantime`);
  }
  return node;
}

function editCustom(source: string, node: Node, after: HoldTapValues): string {
  const before = readHoldTap(source, node);
  const edits: Splice[] = [];
  const added: Line[] = [];

  if (after.displayName !== before.displayName) {
    const prop = node.properties.find((p) => p.name === "display-name");
    if (after.displayName === undefined) {
      if (prop) edits.push(removeStatement(source, prop));
    } else if (prop) {
      edits.push({
        start: prop.value[0].start,
        end: prop.value[0].end,
        text: `"${after.displayName}"`,
      });
    } else {
      added.push(["display-name", `"${after.displayName}"`]);
    }
  }
  edits.push(...editSettings(source, node, before, after, added));

  const bindings = node.properties.find((p) => p.name === "bindings")!;
  cellTokens(bindings).forEach((token, i) => {
    const ref = i ? after.tap : after.hold;
    if (token.text !== ref) {
      edits.push({ start: token.start, end: token.end, text: ref });
    }
  });

  if (after.name !== before.name) {
    const token = node.head[node.head.length - 1];
    edits.push({ start: token.start, end: token.end, text: after.name });
  }
  if (after.label !== before.label) {
    const token = node.head.find((t) => t.text === `${before.label}:`)!;
    edits.push({
      start: token.start,
      end: token.end,
      text: `${after.label}:`,
    });
    for (const at of references(source, before.label)) {
      edits.push({
        start: at,
        end: at + before.label.length + 1,
        text: `&${after.label}`,
      });
    }
  }
  return splice(source, edits);
}

function newNode(values: HoldTapValues, indent: string, newline: string) {
  const lines: Line[] = [
    ["compatible", `"${HOLD_TAP}"`],
    ["#binding-cells", "<2>"],
  ];
  if (values.displayName !== undefined) {
    lines.push(["display-name", `"${values.displayName}"`]);
  }
  lines.push(["bindings", `<${values.hold}>, <${values.tap}>`]);
  for (const [, line] of settingLines(values)) if (line) lines.push(line);
  return [
    `${indent}${values.label}: ${values.name} {`,
    ...lines.map((l) => `${indent}    ${statementText(l)}`),
    `${indent}};`,
  ].join(newline);
}

/** Adds a node at the end of `behaviors`, which is created if absent. */
function appendBehavior(source: string, values: HoldTapValues): string {
  const newline = newlineOf(source);
  const { root } = parseKeymap(source);
  const [behaviors] = containers(root, "behaviors");
  const open = (node: Node) =>
    source.indexOf("{", node.head[node.head.length - 1].end) + 1;

  if (!behaviors) {
    const [top] = topNodes(root);
    if (!top) throw fail("the keymap has no / node");
    const node = newNode(values, "        ", newline);
    const text = ["", "    behaviors {", node, "    };", ""].join(newline);
    const at = open(top);
    return splice(source, [{ start: at, end: at, text }]);
  }

  const outer = indentOf(source, behaviors.start);
  const [first] = behaviors.children;
  const indent = first ? indentOf(source, first.start) : `${outer}    `;
  const node = newNode(values, indent, newline);
  const closing = lineStart(source, behaviors.close);
  if (
    blank(source.slice(closing, behaviors.close)) &&
    closing > open(behaviors)
  ) {
    const gap = behaviors.children.length ? newline : "";
    return splice(source, [
      { start: closing, end: closing, text: gap + node + newline },
    ]);
  }
  return splice(source, [
    {
      start: behaviors.close,
      end: behaviors.close,
      text: newline + node + newline + outer,
    },
  ]);
}

/** A copy of a node under another label and name, right after it. */
function copyNode(source: string, node: Node, values: HoldTapValues): string {
  const newline = newlineOf(source);
  const name = node.head[node.head.length - 1];
  const text = `${indentOf(source, node.start)}${values.label}: ${values.name}${source.slice(name.end, node.end)}`;
  let at = lineEnd(source, node.end);
  if (source[at - 1] === "\r") at--;
  return splice(source, [
    { start: at, end: at, text: newline + newline + text },
  ]);
}

function addOverride(
  source: string,
  ref: string,
  values: HoldTapSettings,
): string {
  const newline = newlineOf(source);
  const lines = settingLines(values).flatMap(([, line]) =>
    line ? [statementText(line)] : [],
  );
  if (!lines.length) throw fail("there is nothing to change");
  const text =
    lines.length === 1
      ? `&${ref} { ${lines[0]} };`
      : [`&${ref} {`, ...lines.map((l) => `    ${l}`), "};"].join(newline);

  const { root } = parseKeymap(source);
  const last = overrides(root).pop();
  if (last) {
    let at = lineEnd(source, last.end);
    if (source[at - 1] === "\r") at--;
    return splice(source, [
      { start: at, end: at, text: newline + newline + text },
    ]);
  }
  const [top] = topNodes(root);
  if (!top) throw fail("the keymap has no / node");
  const at = lineStart(source, top.start);
  return splice(source, [
    { start: at, end: at, text: text + newline + newline },
  ]);
}

function findOverride(source: string, ref: string, expect: string): Node {
  const found = overrides(parseKeymap(source).root).filter(
    (n) => n.name === `&${ref}`,
  );
  if (found.length !== 1) {
    throw fail(`the &${ref} block is no longer in the file`);
  }
  if (source.slice(found[0].start, found[0].end) !== expect) {
    throw fail(`the &${ref} block was changed in the meantime`);
  }
  return found[0];
}

const comments = (source: string, skip: Node[]) => {
  const pattern = /"(?:\\.|[^"\\\n])*"|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;
  return [...source.matchAll(pattern)]
    .filter((m) => m[0][0] === "/")
    .filter((m) => !skip.some((n) => n.start <= m.index! && m.index! < n.end))
    .map((m) => m[0]);
};

/** Everything the file says outside the nodes in `skip`. */
function outline(node: Node, skip: Node[], rename: (s: string) => string) {
  const own = [
    ...node.properties.map((p) => `${p.name}=${rename(words(p).join(" "))}`),
    ...node.others.map((o) => rename(o.head.map((t) => t.text).join(" "))),
  ];
  const children: string[] = node.children
    .filter((c) => !skip.some((s) => s.start === c.start))
    .map((c) => {
      const inner = outline(c, skip, rename);
      // A `behaviors` node may come into being around a new behavior.
      if (c.name === "behaviors" && inner === "[],[]") return "";
      return `${rename(c.head.map((t) => t.text).join(" "))}{${inner}}`;
    })
    .filter(Boolean);
  return `${JSON.stringify(own)},${JSON.stringify(children)}`;
}

/** Refuses a result that changed more than the node it was meant to. */
function check(
  before: string,
  after: string,
  find: (root: Node, side: "before" | "after") => Node | undefined,
  rename: [from: string, to: string] | undefined,
) {
  const parsed = {
    before: parseKeymap(before).root,
    after: parseKeymap(after).root,
  };
  const targets = (side: "before" | "after") => {
    const node = find(parsed[side], side);
    return node ? [node] : [];
  };
  const renamed = (s: string) =>
    rename
      ? s.replace(new RegExp(`&${rename[0]}(?![\\w-])`, "g"), `&${rename[1]}`)
      : s;
  const kept = (side: "before" | "after") =>
    comments(side === "before" ? before : after, targets(side));
  const same =
    outline(parsed.before, targets("before"), renamed) ===
      outline(parsed.after, targets("after"), (s) => s) &&
    // Comments beside a removed or edited statement must survive.
    (rename ? kept("before").map(renamed) : kept("before")).join("\n") ===
      (rename ? kept("after").map(renamed) : kept("after")).join("\n");
  if (!same) {
    throw fail("the edit would have changed more than it should");
  }
}

const custom = (name: string) => (root: Node) =>
  behaviorNodes(root).find((n) => n.name === name);
const override = (ref: string) => (root: Node) =>
  overrides(root).find((n) => n.name === `&${ref}`);

function assertNoProblems(problems: Problems) {
  const found = Object.entries(problems);
  if (found.length) {
    throw new ConversionError(found.map(([field, p]) => `${field}: ${p}`));
  }
}

/**
 * The source with one operation applied. Throws a ConversionError when the
 * file no longer allows it.
 */
export function applyOperation(source: string, op: Operation): string {
  if (op.kind === "delete") {
    const node = findCustom(source, op.name, op.expect);
    const found = readBehaviors(source).custom.find((c) => c.name === op.name)!;
    if (found.compatible !== HOLD_TAP || found.readOnly) {
      throw fail(`"${op.name}" cannot be edited here`);
    }
    if (found.uses.length) {
      throw fail(
        `"${op.name}" is still used by ${[...new Set(found.uses)].join("; ")}`,
      );
    }
    const result = splice(source, [removeNode(source, node)]);
    check(source, result, custom(op.name), undefined);
    return result;
  }

  if (op.kind === "unreconfigure") {
    const node = findOverride(source, op.ref, op.expect);
    const result = splice(source, [removeNode(source, node)]);
    check(source, result, override(op.ref), undefined);
    return result;
  }

  if (op.kind === "reconfigure") {
    if (!isPredefinedHoldTap(op.ref)) throw fail(`&${op.ref} is not editable`);
    let result: string;
    if (op.expect === undefined) {
      if (override(op.ref)(parseKeymap(source).root)) {
        throw fail(`the file already has an &${op.ref} block`);
      }
      assertNoProblems(settingsProblems(source, op.values));
      result = addOverride(source, op.ref, op.values);
    } else {
      const node = findOverride(source, op.ref, op.expect);
      const before = readSettings(source, node);
      assertNoProblems(settingsProblems(source, op.values, before));
      result = splice(source, editSettings(source, node, before, op.values));
    }
    check(source, result, override(op.ref), undefined);
    const node = override(op.ref)(parseKeymap(result).root);
    if (!node || !sameSettings(readSettings(result, node), op.values)) {
      throw fail("the edit did not produce the requested settings");
    }
    return result;
  }

  const { values } = op;
  let result: string;
  if (op.kind === "edit") {
    const node = findCustom(source, op.name, op.expect);
    assertNoProblems(problemsOf(source, values, op.name));
    const before = readHoldTap(source, node);
    result = editCustom(source, node, values);
    check(
      source,
      result,
      (root, side) => custom(side === "before" ? op.name : values.name)(root),
      before.label === values.label ? undefined : [before.label, values.label],
    );
  } else {
    assertNoProblems(problemsOf(source, values));
    if (op.from) {
      const original = findCustom(source, op.from.name, op.from.expect);
      const copied = copyNode(source, original, values);
      const copy = custom(values.name)(parseKeymap(copied).root)!;
      result = editCustom(copied, copy, values);
    } else {
      result = appendBehavior(source, values);
    }
    check(
      source,
      result,
      (root, side) =>
        side === "after" ? custom(values.name)(root) : undefined,
      undefined,
    );
  }
  const node = custom(values.name)(parseKeymap(result).root);
  if (!node || !sameValues(readHoldTap(result, node), values)) {
    throw fail("the edit did not produce the requested behavior");
  }
  return result;
}

/** Applies the operations of a draft in turn. */
export function applyOperations(source: string, ops: Operation[]): string {
  return ops.reduce(applyOperation, source);
}
