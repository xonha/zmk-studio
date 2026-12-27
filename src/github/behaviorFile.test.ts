import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { commitBehaviors, proposeBehaviors } from "./behaviorDraft";
import {
  applyOperation,
  applyOperations,
  HoldTapSettings,
  HoldTapValues,
  Operation,
  problemsOf,
  readBehaviors,
  settingsProblems,
} from "./behaviorFile";
import { GitHubClient, GitHubError } from "./client";
import { diffLines } from "./diff";
import { halfPositions, pickerKeys } from "./keyPositions";
import zmkLayouts from "./zmkLayouts.json";

const corne = readFileSync(
  new URL("./__fixtures__/corne.keymap", import.meta.url),
  "utf8",
);

const file = (source = corne) => readBehaviors(source);
const custom = (label: string, source = corne) =>
  file(source).custom.find((c) => c.label === label)!;
const override = (ref: string, source = corne) =>
  file(source).reconfigurations.find((r) => r.ref === ref)!;
const values = (label: string, source = corne): HoldTapValues => ({
  ...custom(label, source).values!,
});
const edit = (
  label: string,
  changes: Partial<HoldTapValues>,
  source = corne,
): Operation => ({
  kind: "edit",
  name: custom(label, source).name,
  expect: custom(label, source).source,
  values: { ...values(label, source), ...changes },
});
const remove = (label: string, source = corne): Operation => ({
  kind: "delete",
  name: custom(label, source).name,
  expect: custom(label, source).source,
});

/** The changed lines, so that everything else is known to be untouched. */
function changes(before: string, after: string) {
  return diffLines(before, after, 0)
    .filter((l) => l.type === "add" || l.type === "remove")
    .map((l) => `${l.type === "add" ? "+" : "-"}${l.text}`);
}

const fresh: HoldTapValues = {
  label: "hm",
  name: "home_row",
  hold: "&kp",
  tap: "&kp",
  tappingTermMs: 280,
  flags: [],
};

describe("readBehaviors", () => {
  it("lists the custom behaviors with their uses", () => {
    expect(file().custom.map((c) => [c.label, c.name, c.uses])).toEqual([
      ["lsft", "left_shift_positional", ["Layer Main, key position 25"]],
      [
        "rsft",
        "right_shift_positional",
        ["Layer Main, key position 34", "Layer Game, key position 34"],
      ],
    ]);
    expect(values("lsft")).toEqual({
      label: "lsft",
      name: "left_shift_positional",
      hold: "&kp",
      tap: "&kp",
      flavor: "balanced",
      tappingTermMs: 200,
      quickTapMs: 175,
      requirePriorIdleMs: 125,
      positions: [
        6, 7, 8, 9, 10, 11, 18, 19, 20, 21, 22, 23, 30, 31, 32, 33, 34, 35, 39,
        40, 41,
      ],
      flags: ["hold-trigger-on-release"],
      displayName: undefined,
    });
    expect(file().keyCount).toBe(42);
  });

  it("reads a display-name, also of what it cannot edit", () => {
    const source = corne
      .replace(
        "lsft: left_shift_positional {",
        'lsft: left_shift_positional {\n            display-name = "Left Shift";',
      )
      .replace('"zmk,behavior-hold-tap"', '"zmk,behavior-tap-dance"');
    expect(file(source).custom.map((c) => c.displayName)).toEqual([
      "Left Shift",
      undefined,
    ]);
  });

  it("lists the reconfigurations", () => {
    expect(file().reconfigurations.map((r) => [r.ref, r.values])).toEqual([
      ["lt", { tappingTermMs: 150, flags: [] }],
      ["mt", { tappingTermMs: 150, flags: [] }],
    ]);
  });

  it("ignores references in comments and counts those elsewhere", () => {
    const source = corne
      .replace("// Shift no X", "// &lsft &lsft Shift no X")
      .replace(
        'combos { compatible = "zmk,combos"; };',
        'combos { compatible = "zmk,combos"; c { bindings = <&lsft LSHIFT A>; }; };',
      );
    expect(custom("lsft", source).uses).toEqual([
      "Combo c",
      "Layer Main, key position 25",
    ]);
  });

  it("keeps what it cannot edit safely read-only", () => {
    const macro = corne.replace(
      "tapping-term-ms = <200>;",
      "tapping-term-ms = <TERM>;",
    );
    expect(custom("lsft", macro).readOnly).toMatch(/plain number/);
    const defined = corne.replace(
      "quick-tap-ms = <175>;",
      "#define QT 175\n quick-tap-ms = <QT>;",
    );
    expect(custom("lsft", defined).readOnly).toMatch(/preprocessor/);
    const other = corne.replace(
      '"zmk,behavior-hold-tap"',
      '"zmk,behavior-tap-dance"',
    );
    expect(custom("lsft", other).readOnly).toMatch(/Only hold-tap/);
    expect(() => applyOperation(other, remove("lsft", other))).toThrow(
      /cannot be edited/,
    );
    const overridden = `${corne}\n&rsft { retro-tap; };\n`;
    expect(custom("rsft", overridden).readOnly).toMatch(/top-level &rsft/);
    expect(override("rsft", overridden).readOnly).toMatch(/custom behavior/);
  });
});

describe("editing a custom behavior", () => {
  it("changes only the edited values", () => {
    const result = applyOperation(
      corne,
      edit("lsft", { tappingTermMs: 220, flavor: "tap-preferred" }),
    );
    expect(changes(corne, result)).toEqual([
      '-            flavor = "balanced";',
      "-            tapping-term-ms = <200>;",
      '+            flavor = "tap-preferred";',
      "+            tapping-term-ms = <220>;",
    ]);
  });

  it("removes unset properties and adds new ones", () => {
    const result = applyOperation(
      corne,
      edit("lsft", {
        quickTapMs: undefined,
        flags: ["hold-trigger-on-release", "retro-tap"],
        displayName: "Left Shift",
      }),
    );
    expect(changes(corne, result)).toEqual([
      "-            quick-tap-ms = <175>;",
      '+            display-name = "Left Shift";',
      "+            retro-tap;",
    ]);
    expect(values("lsft", result).quickTapMs).toBeUndefined();
  });

  it("yields no diff when nothing changes, even reordering positions", () => {
    const positions = [...values("lsft").positions!].reverse();
    expect(applyOperation(corne, edit("lsft", { positions }))).toBe(corne);
  });

  it("renames a label along with every reference to it", () => {
    const result = applyOperation(
      corne,
      edit("rsft", { label: "right_shift" }),
    );
    const lines = changes(corne, result);
    expect(lines).toHaveLength(6);
    expect(lines).toContain("+        right_shift: right_shift_positional {");
    expect(result).not.toMatch(/&rsft\b/);
    expect(custom("right_shift", result).uses).toHaveLength(2);
  });

  it("renames a node", () => {
    const result = applyOperation(corne, edit("lsft", { name: "shift_z" }));
    expect(changes(corne, result)).toEqual([
      "-        lsft: left_shift_positional {",
      "+        lsft: shift_z {",
    ]);
  });

  it("rejects illegal and colliding names and bad numbers", () => {
    const check = (changes: Partial<HoldTapValues>) =>
      problemsOf(
        corne,
        { ...values("lsft"), ...changes },
        "left_shift_positional",
      );
    expect(check({})).toEqual({});
    expect(check({ label: "rsft" }).label).toBeDefined();
    expect(check({ label: "mt" }).label).toBeDefined();
    expect(check({ label: "1a" }).label).toBeDefined();
    expect(check({ name: "mod_tap" }).name).toBeDefined();
    expect(check({ name: "right_shift_positional" }).name).toBeDefined();
    expect(check({ name: "a b" }).name).toBeDefined();
    expect(check({ tappingTermMs: 0 }).tappingTermMs).toBeDefined();
    expect(check({ quickTapMs: 1.5 }).quickTapMs).toBeDefined();
    expect(check({ positions: [42] }).positions).toBeDefined();
    expect(check({ hold: "&nope" }).hold).toBeDefined();
    expect(() => applyOperation(corne, edit("lsft", { label: "kp" }))).toThrow(
      /predefined/,
    );
  });

  it("adds a behavior at the end of behaviors", () => {
    const result = applyOperation(corne, { kind: "add", values: fresh });
    expect(changes(corne, result)).toEqual([
      "+",
      "+        hm: home_row {",
      '+            compatible = "zmk,behavior-hold-tap";',
      "+            #binding-cells = <2>;",
      "+            bindings = <&kp>, <&kp>;",
      "+            tapping-term-ms = <280>;",
      "+        };",
    ]);
    expect(values("hm", result)).toMatchObject(fresh);
  });

  it("creates behaviors when the file has none, or an empty one", () => {
    const bare =
      '/ {\n    keymap {\n        compatible = "zmk,keymap";\n        a { bindings = <&kp A>; };\n    };\n};\n';
    for (const source of [
      bare,
      bare.replace("/ {\n", "/ {\n    behaviors {};\n"),
    ]) {
      const result = applyOperation(source, { kind: "add", values: fresh });
      expect(values("hm", result)).toMatchObject(fresh);
      expect(result).toContain("        a { bindings = <&kp A>; };");
    }
  });

  it("duplicates a behavior, keeping what it does not know about", () => {
    const source = corne.replace(
      "quick-tap-ms = <175>;",
      "quick-tap-ms = <175>; // fast\n            vendor,thing = <1>;",
    );
    const original = custom("lsft", source);
    const result = applyOperation(source, {
      kind: "add",
      from: { name: original.name, expect: original.source },
      values: { ...original.values!, label: "lsft2", name: "shift_two" },
    });
    expect(custom("lsft2", result).source).toBe(
      custom("lsft", result).source.replace(
        "lsft: left_shift_positional",
        "lsft2: shift_two",
      ),
    );
    expect(changes(source, result).every((l) => l.startsWith("+"))).toBe(true);
  });

  it("blocks deleting a behavior in use", () => {
    expect(() => applyOperation(corne, remove("lsft"))).toThrow(
      /still used by Layer Main/,
    );
  });

  it("deletes an unused behavior", () => {
    const added = applyOperation(corne, { kind: "add", values: fresh });
    expect(applyOperation(added, remove("hm", added))).toBe(corne);
  });
});

describe("reconfigurations", () => {
  const settings: HoldTapSettings = { tappingTermMs: 150, flags: [] };
  const reconfigure = (
    changes: Partial<HoldTapSettings>,
    source = corne,
  ): Operation => ({
    kind: "reconfigure",
    ref: "lt",
    expect: override("lt", source)?.source,
    values: { ...settings, ...changes },
  });

  it("edits one in place", () => {
    const result = applyOperation(
      corne,
      reconfigure({ tappingTermMs: 180, quickTapMs: 90 }),
    );
    expect(changes(corne, result)).toEqual([
      "-&lt { tapping-term-ms = <150>; };",
      "+&lt { tapping-term-ms = <180>; quick-tap-ms = <90>; };",
    ]);
  });

  it("removes one and adds it back", () => {
    const removed = applyOperation(corne, {
      kind: "unreconfigure",
      ref: "lt",
      expect: override("lt").source,
    });
    expect(changes(corne, removed)).toEqual([
      "-&lt { tapping-term-ms = <150>; };",
      "-",
    ]);
    const added = applyOperation(
      removed,
      reconfigure({ flavor: "balanced" }, removed),
    );
    expect(added).toContain(
      '&lt {\n    flavor = "balanced";\n    tapping-term-ms = <150>;\n};',
    );
    expect(override("lt", added).values).toEqual({
      flavor: "balanced",
      ...settings,
    });
  });

  it("validates its numbers", () => {
    expect(
      settingsProblems(corne, { tappingTermMs: 70000, flags: [] })
        .tappingTermMs,
    ).toBeDefined();
  });

  it("refuses a no-op addition", () => {
    const bare = corne.replace("&lt { tapping-term-ms = <150>; };", "");
    expect(() =>
      applyOperation(bare, {
        kind: "reconfigure",
        ref: "lt",
        values: { flags: [] },
      }),
    ).toThrow(/nothing to change/);
  });
});

/** A repository holding one file, that may change under our feet. */
function repository(text: string) {
  const state = { text, sha: 1, conflicts: 0 };
  const client = {
    getFile: async () => ({ text: state.text, sha: `${state.sha}` }),
    putFile: async (next: string, sha: string) => {
      if (state.conflicts-- > 0) {
        state.text = state.text.replace("&kp Q", "&kp A");
        state.sha++;
      }
      if (sha !== `${state.sha}`) throw new GitHubError("conflict", "changed");
      state.text = next;
      state.sha++;
      return { url: "https://example.test/commit" };
    },
  } as unknown as GitHubClient;
  return { state, client };
}

describe("committing a draft", () => {
  const ops = [edit("lsft", { tappingTermMs: 220 })];

  it("commits what was approved", async () => {
    const { state, client } = repository(corne);
    const proposal = (await proposeBehaviors(client, ops))!;
    expect(proposal.message).toBe("update behaviors: lsft");
    const outcome = await commitBehaviors(client, ops, proposal);
    expect(outcome.status).toBe("committed");
    expect(state.text).toBe(applyOperations(corne, ops));
  });

  it.each(["before committing", "while committing"])(
    "keeps a keymap commit made %s, and asks again",
    async (when) => {
      const { state, client } = repository(corne);
      const proposal = (await proposeBehaviors(client, ops))!;
      if (when === "before committing") {
        state.text = corne.replace("&kp Q", "&kp A");
        state.sha++;
      } else state.conflicts = 1;
      const outcome = await commitBehaviors(client, ops, proposal);
      expect(outcome.status).toBe("review");
      expect(state.text).not.toContain("<220>");
      if (outcome.status !== "review") return;
      expect(outcome.proposal.after).toContain("&kp A");
      expect(outcome.proposal.after).toContain("<220>");
    },
  );

  it("names only what differs in the commit message", async () => {
    const add: Operation = { kind: "add", values: fresh };
    const undone = remove("hm", applyOperation(corne, add));
    const { client } = repository(corne);
    const proposal = await proposeBehaviors(client, [add, undone, ...ops]);
    expect(proposal!.message).toBe("update behaviors: lsft");
  });

  it("reports a conflict when the edited behavior changed", async () => {
    const changed = corne.replace("quick-tap-ms = <175>", "quick-tap-ms = <1>");
    const { client } = repository(changed);
    await expect(proposeBehaviors(client, ops)).rejects.toThrow(
      /changed in the meantime/,
    );
  });

  it("will not delete a behavior that has since come into use", async () => {
    const added = applyOperation(corne, { kind: "add", values: fresh });
    const used = added.replace("&kp Q ", "&hm A B ");
    const { client } = repository(used);
    await expect(
      proposeBehaviors(client, [remove("hm", added)]),
    ).rejects.toThrow(/still used by/);
  });

  it("replays dependent operations in turn", async () => {
    const first: Operation = { kind: "add", values: fresh };
    const added = applyOperation(corne, first);
    const second = edit("hm", { label: "hr" }, added);
    expect(applyOperations(corne, [first, second])).toContain("hr: home_row");
  });
});

describe("key positions", () => {
  const known = (name: string) =>
    zmkLayouts.find((l) => l.file === `foostan/corne/${name}`)!;
  const reported = (activeLayoutIndex: number) => ({
    activeLayoutIndex,
    layouts: [known("6column"), known("5column")].map((l) => ({
      name: l.name,
      keys: l.keys.map(([width, height, x, y, r, rx, ry]) => ({
        width,
        height,
        x,
        y,
        r,
        rx,
        ry,
      })),
    })),
  });

  it("draws the file's layout without a keyboard", () => {
    const keys = pickerKeys(42, "config/corne.keymap");
    expect(keys.map((k) => k.position)).toEqual([...Array(42).keys()]);
    expect(halfPositions(keys, "left")).toEqual(values("rsft").positions);
    expect(halfPositions(keys, "right")).toEqual(values("lsft").positions);
  });

  it("maps the keyboard's selected layout onto the file", () => {
    const keys = pickerKeys(42, "config/corne.keymap", reported(1));
    expect(keys).toHaveLength(36);
    const hidden = [...Array(42).keys()].filter(
      (p) => !keys.some((k) => k.position === p),
    );
    expect(hidden).toEqual([0, 11, 12, 23, 24, 35]);
    expect(keys[0].position).toBe(1);
  });

  it("falls back to numbered keys for an unknown count", () => {
    expect(pickerKeys(7, "x.keymap")).toHaveLength(7);
  });
});
