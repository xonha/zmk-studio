import { describe, expect, it } from "vitest";

import { ConversionError } from "./errors";
import { filePositions, KnownLayout, positionMap } from "./layoutOrder";

/** A row of 100x100 keys at the given x coordinates. */
const layout = (
  name: string,
  xs: number[],
  map?: Partial<KnownLayout["map"]> & { positions: number[] },
): KnownLayout => ({
  name,
  keys: xs.map((x) => [100, 100, x, 0, 0, 0, 0]),
  map: map && { group: "g", complete: true, ...map },
});

const reported = ({ name, keys }: KnownLayout) => ({
  name,
  keys: keys.map(([width, height, x, y, r, rx, ry]) => ({
    width,
    height,
    x,
    y,
    r,
    rx,
    ry,
  })),
});

const run = (
  layouts: KnownLayout[],
  active: number,
  count: number,
  table = layouts,
) =>
  filePositions(
    { activeLayoutIndex: active, layouts: layouts.map(reported) },
    count,
    table,
  );

const big = layout("big", [0, 100, 200], { positions: [0, 1, 2] });
const small = layout("small", [100, 200], { positions: [2, 0, 1] });

describe("positionMap", () => {
  it("places keys off the end of the selected layout", () => {
    expect(positionMap(big, small)).toEqual([1, 2, 0]);
  });

  it("matches by geometry when a map is not complete", () => {
    const stock = layout("a", [0, 100, 200], {
      complete: false,
      positions: [0],
    });
    const selected = layout("b", [200, 100, 0], {
      complete: false,
      positions: [2],
    });
    expect(positionMap(stock, selected)).toEqual([2, 1, 0]);
  });

  it("matches by geometry without maps", () => {
    expect(
      positionMap(layout("a", [0, 100, 200]), layout("b", [200, 0])),
    ).toEqual([2, 0]);
  });

  it("does not match by geometry when the map is complete", () => {
    const selected = layout("b", [0, 100], { positions: [1] });
    const stock = layout("a", [0, 100], { positions: [0] });
    expect(positionMap(stock, selected)).toEqual([undefined, 0]);
  });
});

describe("filePositions", () => {
  const unknown = layout("mine", [500, 600]);

  it("uses file order with a single layout, known or not", () => {
    expect(run([unknown], 0, 2, [])).toEqual([0, 1]);
  });

  it("maps the selected layout onto the only one that fits the file", () => {
    expect(run([big, small], 1, 3)).toEqual([1, 2, 0]);
    expect(run([big, small], 0, 3)).toEqual([0, 1, 2]);
  });

  it("counts off the end positions when no layout has that many keys", () => {
    const stock = layout("s", [0, 100], { positions: [0, 1, 2] });
    const selected = layout("t", [0], { positions: [0, 1, 2] });
    expect(run([stock, selected], 0, 3)).toEqual([0, 1, 2]);
  });

  it.each([
    ["unknown layouts", [big, unknown], 1, 3, []],
    ["an unrecognized selected layout", [big, unknown], 1, 3, [big]],
    [
      "ambiguous stock",
      [big, layout("other", [300, 400, 500], { positions: [2, 1, 0] }), small],
      0,
      3,
      undefined,
    ],
    ["no layout that fits", [big, small], 0, 7, undefined],
    [
      "a file key the layout does not cover",
      [big, layout("part", [0], { positions: [0, 1, 1] })],
      1,
      3,
      undefined,
    ],
    [
      "a position outside the file",
      [big, layout("wide", [0, 100], { positions: [0, 1, 5] })],
      1,
      3,
      undefined,
    ],
  ])("refuses %s", (_, layouts, active, count, table) => {
    expect(() => run(layouts, active, count, table ?? layouts)).toThrow(
      ConversionError,
    );
  });
});
