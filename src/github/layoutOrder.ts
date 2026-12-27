// The keyboard reports bindings in the order of the selected physical layout,
// while the keymap file is written for the stock one. This works out which file
// position each reported binding belongs to, following ZMK v0.3
// app/src/physical_layouts.c (zmk_physical_layouts_get_position_map).

import type { PhysicalLayouts } from "@zmkfirmware/zmk-studio-ts-client/keymap";

import { ConversionError } from "./errors";
import zmkLayouts from "./zmkLayouts.json";

export interface KnownLayout {
  name: string;
  /** [width, height, x, y, r, rx, ry] per key. */
  keys: number[][];
  map?: { group: string; complete: boolean; positions: number[] };
}

type Reported = PhysicalLayouts["layouts"][number];

function sameGeometry(reported: Reported, known: KnownLayout) {
  if (reported.keys.length !== known.keys.length) return false;
  // Firmware built without key rotation reports no rotation at all.
  const rotation = reported.keys.some((k) => k.r || k.rx || k.ry);
  return reported.keys.every((key, i) => {
    const [width, height, x, y, r, rx, ry] = known.keys[i];
    return (
      key.width === width &&
      key.height === height &&
      key.x === x &&
      key.y === y &&
      (!rotation || (key.r === r && key.rx === rx && key.ry === ry))
    );
  });
}

function recognize(reported: Reported, table: KnownLayout[]) {
  let matches = table.filter((known) => sameGeometry(reported, known));
  if (matches.length > 1) {
    matches = matches.filter((known) => known.name === reported.name);
  }
  return matches.length === 1 ? matches[0] : undefined;
}

/** The number of bindings a layout spans, counting those "off the end". */
const span = (layout: KnownLayout, other?: KnownLayout) =>
  Math.max(
    layout.keys.length,
    ...[layout, other]
      .flatMap((l) => l?.map?.positions ?? [])
      .map((p) => p + 1),
  );

/** For each index of the `selected` layout, the index in the `stock` one. */
export function positionMap(
  stock: KnownLayout,
  selected: KnownLayout,
): (number | undefined)[] {
  const source = stock.map;
  const dest = selected.map;
  if (source && dest && source.group !== dest.group) {
    throw new ConversionError([
      `the physical layouts "${stock.name}" and "${selected.name}" have unrelated position maps`,
    ]);
  }
  const mapped = source && dest;
  const length = mapped ? span(selected, stock) : selected.keys.length;
  const complete = (source ?? dest)?.complete ?? false;

  return Array.from({ length }, (_, b) => {
    if (mapped) {
      const m = dest.positions.indexOf(b);
      if (m >= 0) return source.positions[m];
    }
    const key = selected.keys[b];
    if (complete || !key) return undefined;
    const old = stock.keys.findIndex((k) => k[2] === key[2] && k[3] === key[3]);
    return old < 0 ? undefined : old;
  });
}

/**
 * For each binding the keyboard reports, its position in a file with `count`
 * bindings per layer. Throws a ConversionError unless that is certain.
 */
export function filePositions(
  { activeLayoutIndex, layouts }: PhysicalLayouts,
  count: number,
  table: KnownLayout[] = zmkLayouts,
): number[] {
  const identity = Array.from({ length: count }, (_, i) => i);
  if (layouts.length === 1) return identity;

  const refuse = (reason: string) => {
    const names = layouts.map((l) => `"${l.name}"`).join(", ");
    return new ConversionError([
      `cannot tell how the physical layouts (${names}) map onto the keymap file: ${reason}`,
    ]);
  };
  const active = layouts[activeLayoutIndex];
  if (!active) throw refuse("the keyboard reports no selected layout");

  const known = layouts.map((layout) => recognize(layout, table));
  const indices = layouts.map((_, i) => i);
  // The file is written for the stock layout, which is not reported.
  let candidates = indices.filter((i) => layouts[i].keys.length === count);
  if (!candidates.length) {
    if (known.some((k) => !k)) throw refuse("unrecognized layout");
    candidates = indices.filter((i) => span(known[i]!) === count);
  }
  if (!candidates.length) {
    throw refuse(`no layout fits ${count} bindings per layer`);
  }

  const maps = candidates.map((candidate) => {
    if (candidate === activeLayoutIndex) return identity;
    const stock = known[candidate];
    const selected = known[activeLayoutIndex];
    if (!stock || !selected) throw refuse("unrecognized layout");

    const map = positionMap(stock, selected);
    if (map.length > count || map.some((p) => p !== undefined && p >= count)) {
      throw refuse(`"${active.name}" reaches beyond the keys in the file`);
    }
    const covered = new Set(map);
    const missing = identity.filter((p) => !covered.has(p));
    if (missing.length) {
      throw refuse(
        `"${active.name}" does not cover key ${missing.map((p) => p + 1).join(", ")} of the file`,
      );
    }
    return map as number[];
  });

  if (maps.some((map) => map.join() !== maps[0].join())) {
    throw refuse("more than one of them could be the one the file is for");
  }
  return maps[0];
}
