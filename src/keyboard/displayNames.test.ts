import { describe, expect, it } from "vitest";

import { withDisplayNames } from "./displayNames";

const behaviors = (...names: string[]) =>
  Object.fromEntries(
    names.map((displayName, id) => [id, { id, displayName, metadata: [] }]),
  );
const shown = (reported: string[], names: [string, string][]) =>
  Object.values(withDisplayNames(behaviors(...reported), new Map(names))).map(
    (b) => b.displayName,
  );

describe("withDisplayNames", () => {
  it("renames the behaviors the file has a display-name for", () => {
    expect(shown(["Key Press", "shift_l"], [["shift_l", "Left"]])).toEqual([
      "Key Press",
      "Left",
    ]);
  });

  it("keeps the reported names where shown ones would clash", () => {
    expect(
      shown(
        ["a", "b", "c", "Key Press"],
        [
          ["a", "Same"],
          ["b", "Same"],
          ["c", "Key Press"],
        ],
      ),
    ).toEqual(["a", "b", "c", "Key Press"]);
    // "b" stays itself, so "a" cannot be shown as it either.
    expect(
      shown(
        ["a", "b", "c"],
        [
          ["a", "b"],
          ["b", "X"],
          ["c", "X"],
        ],
      ),
    ).toEqual(["a", "b", "c"]);
  });
});
