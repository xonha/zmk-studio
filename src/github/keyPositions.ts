// The keys to draw when picking positions of the keymap file, which are those of
// the matrix transform, not of whatever layout the keyboard is showing.

import type { PhysicalLayouts } from "@zmkfirmware/zmk-studio-ts-client/keymap";

import { filePositions, KnownLayout } from "./layoutOrder";
import zmkLayouts from "./zmkLayouts.json";

export interface PickerKey {
  /** In hundredths of a key, as a physical layout reports them. */
  x: number;
  y: number;
  width: number;
  height: number;
  r: number;
  rx: number;
  ry: number;
  /** Index of this key in the keymap file. */
  position: number;
}

const fromKnown = ([width, height, x, y, r, rx, ry]: number[], i: number) => ({
  width,
  height,
  x,
  y,
  r,
  rx,
  ry,
  position: i,
});

/**
 * The layout the keyboard has selected, when its keys can be placed in the file
 * for certain; else the known layout with `count` keys, preferring the keyboard
 * the keymap file is named after; else numbered squares.
 */
export function pickerKeys(
  count: number,
  keymapPath: string,
  reported?: PhysicalLayouts,
  table: (KnownLayout & { file?: string })[] = zmkLayouts,
): PickerKey[] {
  const active = reported?.layouts[reported.activeLayoutIndex];
  if (reported && active) {
    try {
      const positions = filePositions(reported, count, table);
      // Positions past the keys of a layout are those it does not show. With
      // one layout there is no mapping, so it has to have every key.
      if (reported.layouts.length > 1 || active.keys.length === count) {
        return active.keys.map((k, i) => ({
          width: k.width,
          height: k.height,
          x: k.x,
          y: k.y,
          r: k.r || 0,
          rx: k.rx || 0,
          ry: k.ry || 0,
          position: positions[i],
        }));
      }
    } catch {
      // Not certain: show a layout made for the file instead.
    }
  }

  const keyboard = keymapPath
    .split("/")
    .pop()!
    .replace(/\.keymap$/, "");
  const sized = table.filter((l) => l.keys.length === count);
  const named = sized.filter((l) => l.file?.split("/").includes(keyboard));
  const candidates = named.length ? named : sized;
  const shapes = new Set(candidates.map((l) => JSON.stringify(l.keys)));
  if (shapes.size === 1) return candidates[0].keys.map(fromKnown);

  return Array.from({ length: count }, (_, i) =>
    fromKnown([100, 100, (i % 12) * 100, Math.floor(i / 12) * 100, 0, 0, 0], i),
  );
}

/** The file positions of the keys drawn left or right of the middle. */
export function halfPositions(
  keys: PickerKey[],
  half: "left" | "right",
): number[] {
  const middle =
    (Math.min(...keys.map((k) => k.x)) +
      Math.max(...keys.map((k) => k.x + k.width))) /
    2;
  return keys
    .filter((k) => k.x + k.width / 2 < middle === (half === "left"))
    .map((k) => k.position);
}
