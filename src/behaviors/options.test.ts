import { describe, expect, it } from "vitest";

import { optionLabel, searchOptions, usageOptions } from "./options";

const options = usageOptions(101, 0x3ff);
const first = (query: string) => searchOptions(options, query)[0]?.short;

describe("usageOptions", () => {
  it("keeps the modifier keys above the keyboard maximum", () => {
    expect(options.some((o) => o.value === 0x0700e1)).toBe(true);
    expect(options.some((o) => o.value === 0x070066)).toBe(false);
  });
});

describe("searchOptions", () => {
  it("puts the exact label first", () => {
    expect(first("a")).toBe("A");
    expect(first("esc")).toBe("Esc");
    expect(first("1")).toBe("1");
  });

  it("finds keys by their full name, ignoring spaces and case", () => {
    expect(first("escape")).toBe("Esc");
    expect(first("left shift")).toBe("Shft");
    expect(first("page down")).toBe("PgDn");
  });

  it("returns everything for an empty query and nothing for nonsense", () => {
    expect(searchOptions(options, "  ")).toBe(options);
    expect(searchOptions(options, "zzzz")).toEqual([]);
  });
});

describe("optionLabel", () => {
  const label = (value: number, mods?: number) =>
    optionLabel(options.find((o) => o.value === value)!, mods);

  it("names a key once, in full", () => {
    expect(label(0x07001d)).toBe("Z");
    expect(label(0x0700e1)).toBe("L Shift");
    expect(label(0x0700e0)).toBe("L Ctrl");
  });

  it("includes the implicit modifiers", () => {
    expect(label(0x070014, 0x40)).toBe("R Alt + Q");
    expect(label(0x070014, 0x81)).toBe("L Ctrl + R GUI + Q");
  });

  it("falls back to the short name", () => {
    expect(optionLabel({ value: 1, short: "Next Profile" })).toBe(
      "Next Profile",
    );
  });
});
