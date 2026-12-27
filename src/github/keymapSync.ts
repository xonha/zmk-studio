// Applies the keyboard's bindings and layer names to the source of a .keymap,
// touching only what differs.

import type {
  BehaviorBinding,
  PhysicalLayouts,
} from "@zmkfirmware/zmk-studio-ts-client/keymap";

import { ConversionError } from "./errors";
import {
  cellTokens,
  Node,
  ParsedKeymap,
  parseKeymap,
  property,
  stringValue,
  Token,
  walk,
} from "./keymapParser";
import { filePositions } from "./layoutOrder";
import {
  BehaviorDef,
  BUILTIN_BEHAVIORS,
  COMMANDS,
  COMMANDS_WITH_ARGUMENT,
  constantCells,
  MOUSE_BUTTONS,
  moveX,
  moveY,
  ParamKind,
  pointingConstants,
} from "./zmkBehaviors";
import {
  keycodeName,
  KEYCODES,
  MODIFIERS,
  normalizeUsage,
} from "./zmkKeycodes";

export interface KeyboardLayer {
  /** Position of the layer in the devicetree; the array is in current order. */
  id: number;
  name: string;
  bindings: BehaviorBinding[];
}

export interface KeyboardState {
  layers: KeyboardLayer[];
  /** behaviorId to the display name the keyboard reports for it. */
  behaviors: Record<number, string>;
  /** Bindings are in the order of the selected one. */
  physicalLayouts: PhysicalLayouts;
}

export interface SyncResult {
  text: string;
  changed: boolean;
  /** Names of the layers that differ, as on the keyboard. */
  changedLayers: string[];
}

interface Binding {
  behavior: BehaviorDef;
  ref: Token;
  params: Token[];
  /** Cells of each param token; constants such as BT_CLR hold two. */
  cells: number[][];
}

interface Layer {
  node: Node;
  name: string;
  bindings: Binding[];
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

interface Source {
  behaviors: Map<string, BehaviorDef>;
  layers: Layer[];
}

// ---------------------------------------------------------------- expressions

function createEvaluator(defines: ParsedKeymap["defines"]) {
  const override = (name: string, fallback: number) => {
    const value = Number(defines.get(name)?.replace(/[()]/g, "") || fallback);
    return Number.isInteger(value) ? value : fallback;
  };
  const move = override("ZMK_POINTING_DEFAULT_MOVE_VAL", 600);
  const scroll = override("ZMK_POINTING_DEFAULT_SCRL_VAL", 10);
  const constants = constantCells(move, scroll);

  /** The cells an expression stands for, or undefined if unknown. */
  function evaluate(
    expression: string,
    seen: Set<string> = new Set(),
  ): number[] | undefined {
    const text = expression.trim();
    if (/^-?(0x[0-9a-f]+|\d+)$/i.test(text)) return [Number(text) >>> 0];

    if (/^\w+$/.test(text)) {
      const body = defines.get(text);
      if (body !== undefined) {
        return seen.has(text)
          ? undefined
          : evaluate(body, new Set([...seen, text]));
      }
      const keycode = KEYCODES.get(text);
      return keycode === undefined ? constants.get(text) : [keycode];
    }

    const call = text.match(/^(\w*)\s*\(([\s\S]*)\)$/);
    if (!call) return undefined;
    const [, fn, inner] = call;
    const args = inner.split(",");
    if (fn === "MOVE" && args.length === 2) {
      const [x, y] = args.map((a) => single(a, seen));
      return x === undefined || y === undefined
        ? undefined
        : [(moveX(x) + moveY(y)) >>> 0];
    }
    const value = single(inner, seen);
    if (value === undefined) return undefined;
    if (fn === "") return [value];
    if (fn === "MOVE_X") return [moveX(value)];
    if (fn === "MOVE_Y") return [moveY(value)];
    const modifier = MODIFIERS.find(([name]) => name === fn);
    return modifier ? [((modifier[1] << 24) | value) >>> 0] : undefined;
  }

  function single(expression: string, seen?: Set<string>) {
    const cells = evaluate(expression, seen);
    return cells?.length === 1 ? cells[0] : undefined;
  }

  return { evaluate, pointing: pointingConstants(move, scroll) };
}

// -------------------------------------------------------------------- reading

function behaviorRegistry(root: Node): Map<string, BehaviorDef> {
  const registry = new Map(BUILTIN_BEHAVIORS.map((b) => [b.ref, b]));

  const add = (ref: string, node: Node, base?: BehaviorDef) => {
    const compatible = property(node, "compatible")
      ? (stringValue(node, "compatible") as string)
      : undefined;
    const cellsProp = property(node, "#binding-cells");
    const cells = cellsProp
      ? Number(cellTokens(cellsProp)[0]?.text)
      : base?.cells ?? 0;

    let kinds: ParamKind[] =
      base?.kinds ?? Array<ParamKind>(cells).fill("value");
    const children = property(node, "bindings");
    if (compatible === "zmk,behavior-hold-tap" && children) {
      kinds = cellTokens(children).map(
        (t) => registry.get(t.text.slice(1))?.kinds[0] ?? "value",
      );
    }

    registry.set(ref, {
      ref,
      cells,
      kinds,
      displayName:
        stringValue(node, "display-name") ??
        stringValue(node, "label") ??
        base?.displayName ??
        node.name,
      nodeName: node.isOverride ? base?.nodeName : node.name,
    });
  };

  for (const node of walk(root)) {
    const compatible = property(node, "compatible");
    const value = compatible?.value[0]?.text ?? "";
    if (node.label && /^"zmk,(behavior|macro)/.test(value)) {
      add(node.label, node);
    } else if (node.isOverride && registry.has(node.name.slice(1))) {
      add(node.name.slice(1), node, registry.get(node.name.slice(1)));
    }

    for (const other of node.others) {
      const macro = other.head[0].text.match(
        /^ZMK_MACRO([12]?)\s*\(\s*(\w+)\s*,([\s\S]*)\)$/,
      );
      if (!macro) continue;
      const [, params, name, body] = macro;
      const cells = Number(params || 0);
      const displayName = body.match(/display-name\s*=\s*"([^"\\]*)"/)?.[1];
      registry.set(name, {
        ref: name,
        cells,
        kinds: Array<ParamKind>(cells).fill("value"),
        displayName: displayName ?? name,
        nodeName: name,
      });
    }
  }

  return registry;
}

function readLayer(
  node: Node,
  behaviors: Map<string, BehaviorDef>,
  evaluate: (expression: string) => number[] | undefined,
  problems: string[],
): Layer {
  const name =
    stringValue(node, "display-name") ?? stringValue(node, "label") ?? "";
  const where = `layer "${name || node.name}"`;
  const prop = property(node, "bindings");
  const bindings: Binding[] = [];
  if (!prop) {
    problems.push(`${where} has no bindings`);
    return { node, name, bindings };
  }

  const tokens = cellTokens(prop);
  for (let i = 0; i < tokens.length; ) {
    const ref = tokens[i++];
    const key = `${where}, key ${bindings.length + 1}`;
    const behavior = behaviors.get(ref.text.slice(1));
    if (!ref.text.startsWith("&") || !behavior) {
      problems.push(`${key}: unknown behavior "${ref.text}" in the keymap`);
      break;
    }

    const params: Token[] = [];
    const cells: number[][] = [];
    let count = 0;
    while (count < behavior.cells && tokens[i]?.text[0] !== "&") {
      const token = tokens[i++];
      const value = token && evaluate(token.text);
      if (!value) {
        problems.push(
          token
            ? `${key}: unknown keycode or value "${token.text}" in the keymap`
            : `${key}: ${ref.text} is missing a parameter`,
        );
        return { node, name, bindings };
      }
      params.push(token);
      cells.push(value);
      count += value.length;
    }
    if (count !== behavior.cells) {
      problems.push(`${key}: wrong number of parameters for ${ref.text}`);
      break;
    }
    bindings.push({ behavior, ref, params, cells });
  }

  return { node, name, bindings };
}

function readSource(
  parsed: ParsedKeymap,
  evaluate: (expression: string) => number[] | undefined,
): Source {
  const keymaps = [...walk(parsed.root)].filter((node) =>
    property(node, "compatible")?.value.some((t) => t.text === '"zmk,keymap"'),
  );
  if (keymaps.length !== 1) {
    throw new ConversionError([
      keymaps.length
        ? "the file has more than one keymap node"
        : 'the file has no node with compatible = "zmk,keymap"',
    ]);
  }
  const [keymap] = keymaps;
  if (keymap.others.some((s) => s.head[0].text.includes("("))) {
    throw new ConversionError([
      "the keymap node uses a macro, so its layers cannot be read",
    ]);
  }
  const overridden = [...walk(parsed.root)].some(
    (node) =>
      node.isOverride &&
      keymap.children.some((layer) => layer.label === node.name.slice(1)),
  );
  if (overridden) {
    throw new ConversionError([
      "a layer is overridden elsewhere in the file, which is not supported",
    ]);
  }

  const enabled = keymap.children.map((node) => {
    if (!property(node, "status")) return true;
    return ["okay", "ok"].includes(stringValue(node, "status") as string);
  });
  const count = enabled.filter(Boolean).length;
  if (enabled.slice(0, count).includes(false)) {
    throw new ConversionError([
      "a disabled or reserved layer comes before an enabled one, which is not supported",
    ]);
  }

  const behaviors = behaviorRegistry(parsed.root);
  const problems: string[] = [];
  const layers = keymap.children
    .slice(0, count)
    .map((node) => readLayer(node, behaviors, evaluate, problems));
  if (problems.length) throw new ConversionError(problems);

  return { behaviors, layers };
}

// ------------------------------------------------------------------ comparing

function checkLayers(layers: Layer[], keyboard: KeyboardState) {
  const count = keyboard.layers.length;
  if (count !== layers.length) {
    throw new ConversionError([
      `the keyboard has ${count} layers and the keymap file has ${layers.length}; adding or removing layers is not supported yet`,
    ]);
  }
  if (keyboard.layers.some((layer, index) => layer.id !== index)) {
    throw new ConversionError([
      `the layers were reordered or replaced on the keyboard (order is now ${keyboard.layers
        .map((l) => l.id + 1)
        .join(", ")}); this is not supported yet`,
    ]);
  }
  const problems = layers.flatMap((layer, i) => {
    const onKeyboard = keyboard.layers[i].bindings.length;
    return onKeyboard === layer.bindings.length
      ? []
      : [
          `layer "${layer.name}" has ${layer.bindings.length} bindings in the file and ${onKeyboard} on the keyboard`,
        ];
  });
  if (problems.length) throw new ConversionError(problems);
}

const normalize = (kind: ParamKind, value: number) =>
  kind === "key" ? normalizeUsage(value) : value >>> 0;

function wantedParams(behavior: BehaviorDef, binding: BehaviorBinding) {
  return [binding.param1, binding.param2]
    .slice(0, behavior.cells)
    .map((value, i) => normalize(behavior.kinds[i], value));
}

function sameBinding(
  current: Binding,
  behavior: BehaviorDef,
  wanted: number[],
) {
  return (
    current.behavior.ref === behavior.ref &&
    current.cells
      .flat()
      .every((v, i) => normalize(behavior.kinds[i], v) === wanted[i])
  );
}

// -------------------------------------------------------------------- writing

type Spellings = Map<string, string>;

/** How the file already spells each value, to keep its style. */
function fileSpellings(layers: Layer[]): Spellings {
  const spellings: Spellings = new Map();
  for (const { behavior, params, cells } of layers.flatMap((l) => l.bindings)) {
    let cell = 0;
    params.forEach((token, i) => {
      const kind = behavior.kinds[cell];
      if (cells[i].length === 1) {
        const key = `${kind}:${normalize(kind, cells[i][0])}`;
        if (!spellings.has(key)) spellings.set(key, token.text);
      }
      cell += cells[i].length;
    });
  }
  return spellings;
}

function createWriter(
  spellings: Spellings,
  pointing: ReturnType<typeof pointingConstants>,
) {
  const nameOf = (table: Record<string, number>, value: number) =>
    Object.keys(table).find((name) => table[name] === value);

  function spell(kind: ParamKind, value: number): string | undefined {
    const existing = spellings.get(`${kind}:${value}`);
    if (existing !== undefined) return existing;
    if (kind === "key") return keycodeName(value);
    if (kind === "layer" || kind === "value") return String(value);
    if (kind === "mouse") return nameOf(MOUSE_BUTTONS, value);
    if (kind === "move") return nameOf(pointing.move, value);
    if (kind === "scroll") return nameOf(pointing.scroll, value);
    return COMMANDS[kind]?.[value];
  }

  /** The source text of each parameter token. */
  return function params(
    behavior: BehaviorDef,
    values: number[],
  ): string[] | undefined {
    const out: string[] = [];
    for (let i = 0; i < values.length; i++) {
      const kind = behavior.kinds[i];
      const command = COMMANDS[kind]?.[values[i]];
      if (command !== undefined && behavior.cells === 2) {
        out.push(command);
        if (COMMANDS_WITH_ARGUMENT.has(command)) out.push(String(values[1]));
        else if (values[1] !== 0) return undefined;
        return out;
      }
      const text = spell(kind, values[i]);
      if (text === undefined) return undefined;
      out.push(text);
    }
    return out;
  };
}

/**
 * Replaces a span, then grows or shrinks the spaces after it so that whatever
 * follows on the line stays in its column.
 */
function alignedEdit(source: string, edit: Edit): Edit {
  const spaces = /^ */.exec(source.slice(edit.end))![0].length;
  const next = source[edit.end + spaces];
  if (!spaces || next === undefined || "\r\n".includes(next)) return edit;
  const delta = edit.text.length - (edit.end - edit.start);
  return {
    start: edit.start,
    end: edit.end + spaces,
    text: edit.text + " ".repeat(Math.max(1, spaces - delta)),
  };
}

/** Rewrites only the changed tokens when the shape of the binding is kept. */
function bindingEdit(
  source: string,
  current: Binding,
  behavior: BehaviorDef,
  params: string[],
  wanted: number[],
): Edit {
  const start = current.ref.start;
  const end = (current.params[current.params.length - 1] ?? current.ref).end;
  const sameShape =
    current.behavior.ref === behavior.ref &&
    current.params.length === params.length &&
    current.cells.every((c) => c.length === 1);

  if (!sameShape) {
    return { start, end, text: [`&${behavior.ref}`, ...params].join(" ") };
  }

  let text = source.slice(start, end);
  for (let i = current.params.length - 1; i >= 0; i--) {
    const kind = behavior.kinds[i];
    if (normalize(kind, current.cells[i][0]) === wanted[i]) continue;
    const token = current.params[i];
    text =
      text.slice(0, token.start - start) +
      params[i] +
      text.slice(token.end - start);
  }
  return { start, end, text };
}

function nameEdit(source: string, node: Node, name: string): Edit {
  const quoted = `"${name.replace(/["\\]/g, "\\$&")}"`;
  const existing = property(node, "display-name");
  if (existing) {
    const [token] = existing.value;
    return { start: token.start, end: token.end, text: quoted };
  }
  const before = property(node, "bindings")!;
  const lineStart = source.lastIndexOf("\n", before.start) + 1;
  const indent = source.slice(lineStart, before.start);
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  return {
    start: before.start,
    end: before.start,
    text: /^[ \t]*$/.test(indent)
      ? `display-name = ${quoted};${newline}${indent}`
      : `display-name = ${quoted}; `,
  };
}

function compare(source: string, keyboard: KeyboardState) {
  const parsed = parseKeymap(source);
  const { evaluate, pointing } = createEvaluator(parsed.defines);
  const { behaviors, layers } = readSource(parsed, evaluate);
  checkLayers(layers, keyboard);
  const positions = layers.length
    ? filePositions(keyboard.physicalLayouts, layers[0].bindings.length)
    : [];

  const byName = new Map<string, BehaviorDef[]>();
  for (const behavior of behaviors.values()) {
    const list = byName.get(behavior.displayName) ?? [];
    byName.set(behavior.displayName, [...list, behavior]);
  }
  // A display-name wins; without one, the firmware may predate it.
  const called = (name: string) =>
    byName.get(name) ??
    [...behaviors.values()].filter((b) => b.nodeName === name);
  const write = createWriter(fileSpellings(layers), pointing);

  const edits: Edit[] = [];
  const changedLayers: string[] = [];
  const problems: string[] = [];

  layers.forEach((layer, l) => {
    const target = keyboard.layers[l];
    const label = target.name || layer.name || `layer ${l + 1}`;
    const before = edits.length;

    if (target.name !== layer.name) {
      edits.push(nameEdit(source, layer.node, target.name));
    }

    const bindings: BehaviorBinding[] = [];
    positions.forEach((k, i) => (bindings[k] = target.bindings[i]));

    layer.bindings.forEach((current, k) => {
      const binding = bindings[k];
      const where = `layer "${label}", key ${k + 1}`;
      const name = keyboard.behaviors[binding.behaviorId];
      if (name === undefined) {
        problems.push(
          `${where}: the keyboard reports an unknown behavior (id ${binding.behaviorId})`,
        );
        return;
      }
      const matches = called(name);
      if (matches.length !== 1) {
        problems.push(
          matches.length
            ? `${where}: more than one behavior is called "${name}" (${matches.map((b) => `&${b.ref}`).join(", ")})`
            : `${where}: unknown behavior "${name}"`,
        );
        return;
      }
      const [behavior] = matches;
      const wanted = wantedParams(behavior, binding);
      if (sameBinding(current, behavior, wanted)) return;

      const params = write(behavior, wanted);
      if (!params) {
        const values = wanted.map((v) => `0x${v.toString(16)}`).join(", ");
        problems.push(
          `${where}: unknown keycode or value for &${behavior.ref} (${values})`,
        );
        return;
      }
      edits.push(
        alignedEdit(
          source,
          bindingEdit(source, current, behavior, params, wanted),
        ),
      );
    });

    if (edits.length > before) changedLayers.push(label);
  });

  if (problems.length) throw new ConversionError(problems);
  return { edits, changedLayers };
}

/**
 * Returns the keymap source updated to match the keyboard. Throws a
 * ConversionError, changing nothing, if anything cannot be converted.
 */
export function syncKeymap(
  source: string,
  keyboard: KeyboardState,
): SyncResult {
  const { edits, changedLayers } = compare(source, keyboard);

  let text = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  }

  // The output must read back as exactly the keyboard's state.
  if (edits.length && compare(text, keyboard).edits.length) {
    throw new ConversionError([
      "the updated keymap did not read back as the keyboard state",
    ]);
  }

  return { text, changed: text !== source, changedLayers };
}
