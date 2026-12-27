import { describe, expect, it } from "vitest";

import corne from "./__fixtures__/corne.keymap?raw";
import { ConversionError } from "./errors";
import { KeyboardState, syncKeymap } from "./keymapSync";
import zmkLayouts from "./zmkLayouts.json";
import { BUILTIN_BEHAVIORS } from "./zmkBehaviors";
import { keycodeName, KEYCODES, normalizeUsage } from "./zmkKeycodes";

// The keyboard state matching the fixture, written independently of the parser.
const names = [
  ...BUILTIN_BEHAVIORS.map((b) => b.displayName),
  "left_shift_positional",
  "right_shift_positional",
];
const refs = [...BUILTIN_BEHAVIORS.map((b) => b.ref), "lsft", "rsft"];
const behaviors = Object.fromEntries(names.map((n, i) => [i + 10, n]));
const id = (ref: string) => refs.indexOf(ref) + 10;
const usage = (id: number) => 0x070000 + id;
const LSHIFT = 0x02000000;

function code(token: string): number {
  const call = token.match(/^(LS|RA)\((.*)\)$/);
  if (call) {
    const bit = call[1] === "LS" ? LSHIFT : 0x40000000;
    return (bit | code(call[2])) >>> 0;
  }
  if (token === "MB1") return 1;
  if (token === "MB2") return 2;
  if (token === "MB3") return 4;
  if (/^\d+$/.test(token)) return Number(token);
  const value = KEYCODES.get(token);
  if (value === undefined) throw new Error(`no keycode ${token}`);
  return value;
}

/** Turns `&ref p1 p2` groups of the fixture into bindings. */
function fixtureState(): KeyboardState {
  const layers = [
    ...corne.matchAll(/display-name = "(.*)";[\s\S]*?bindings = <([^;]*)>;/g),
  ].map(([, name, bindings], index) => ({
    id: index,
    name,
    bindings: bindings
      .split("&")
      .slice(1)
      .map((group) => {
        const [ref, ...params] = group.trim().split(/\s+/);
        const [param1 = 0, param2 = 0] = params.map(code);
        return { behaviorId: id(ref), param1, param2 };
      }),
  }));
  // A single layout: the keyboard reports bindings in file order.
  const physicalLayouts = {
    activeLayoutIndex: 0,
    layouts: [{ name: "Default", keys: [] }],
  };
  return { layers, behaviors, physicalLayouts };
}

function changed(change: (state: KeyboardState) => void, source = corne) {
  const state = fixtureState();
  change(state);
  const result = syncKeymap(source, state);
  // Reading the output back gives exactly the keyboard state.
  expect(syncKeymap(result.text, state).changed).toBe(false);
  return result;
}

const set = (layer: number, key: number, ref: string, param1 = 0, param2 = 0) =>
  changed((s) => {
    s.layers[layer].bindings[key] = { behaviorId: id(ref), param1, param2 };
  });

/** The lines that differ, as [before, after]. */
function lineChanges(after: string, before = corne) {
  const a = before.split("\n");
  const b = after.split("\n");
  expect(b.length).toBe(a.length);
  return a.flatMap((line, i) => (line === b[i] ? [] : [[line, b[i]]]));
}

/** The whitespace-separated tokens that differ. */
function tokenChanges(after: string) {
  const a = corne.split(/\s+/);
  const b = after.split(/\s+/);
  expect(b.length).toBe(a.length);
  return a.flatMap((t, i) => (t === b[i] ? [] : [[t, b[i]]]));
}

const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(ConversionError);
    return (e as ConversionError).message;
  }
  throw new Error("expected a ConversionError");
};

describe("syncKeymap on the Corne keymap", () => {
  it("has a complete fixture state", () => {
    const state = fixtureState();
    expect(state.layers.map((l) => l.name)).toEqual([
      "Main",
      "Game",
      "Upper",
      "Lower",
      "Extra",
    ]);
    expect(state.layers.map((l) => l.bindings.length)).toEqual(
      Array(5).fill(42),
    );
  });

  it("changes nothing for an identical keyboard", () => {
    const result = syncKeymap(corne, fixtureState());
    expect(result).toEqual({ text: corne, changed: false, changedLayers: [] });
  });

  it("changes one key and keeps the columns", () => {
    const { text, changedLayers } = set(0, 1, "kp", code("Z"));
    expect(tokenChanges(text)).toEqual([["Q", "Z"]]);
    expect(lineChanges(text)).toHaveLength(1);
    expect(changedLayers).toEqual(["Main"]);
  });

  it("changes a modified key and keeps the following column", () => {
    const { text } = set(2, 6, "kp", code("LS(SEMI)"));
    const [[before, after]] = lineChanges(text);
    // LS(SEMI) is the named keycode COLON.
    expect(tokenChanges(text)).toEqual([["LS(BACKSLASH)", "COLON"]]);
    expect(after.length).toBe(before.length);
  });

  it("wraps a keycode without a name in modifier functions", () => {
    const { text } = set(0, 1, "kp", (0x03000000 | code("A")) >>> 0);
    expect(lineChanges(text)[0][1]).toContain("&kp LC(LS(A))");
  });

  it("uses the file's spelling for a value", () => {
    const { text } = set(0, 1, "kp", code("LS(BACKSLASH)"));
    expect(tokenChanges(text)).toEqual([["Q", "LS(BACKSLASH)"]]);
  });

  it("changes the tap key of a custom hold-tap", () => {
    const { text } = set(0, 25, "lsft", code("LEFT_SHIFT"), code("Y"));
    expect(tokenChanges(text)).toEqual([["Z", "Y"]]);
    expect(lineChanges(text)[0][1]).toContain("&lsft LEFT_SHIFT Y  &kp X");
  });

  it("changes the hold of &mt and the layer of &lt", () => {
    expect(
      tokenChanges(set(0, 36, "mt", code("LEFT_ALT"), code("TAB")).text),
    ).toEqual([["LCTRL", "LEFT_ALT"]]);
    expect(tokenChanges(set(0, 37, "lt", 4, code("SPACE")).text)).toEqual([
      ["2", "4"],
    ]);
  });

  it("changes &mo and &to", () => {
    expect(tokenChanges(set(2, 40, "mo", 3).text)).toEqual([["4", "3"]]);
    expect(tokenChanges(set(3, 39, "to", 1).text)).toEqual([["0", "1"]]);
  });

  it("replaces the whole binding when the behavior changes", () => {
    const { text } = set(0, 1, "mo", 2);
    expect(lineChanges(text)[0][1]).toContain("&mo 2               &kp W");
    const custom = set(0, 2, "rsft", code("RSHIFT"), code("W"));
    expect(lineChanges(custom.text)[0][1]).toContain(
      "&rsft RIGHT_SHIFT W &kp E",
    );
  });

  it("renames a layer", () => {
    const { text, changedLayers } = changed((s) => {
      s.layers[1].name = "Jogo";
    });
    expect(lineChanges(text)).toEqual([
      [
        '            display-name = "Game";',
        '            display-name = "Jogo";',
      ],
    ]);
    expect(changedLayers).toEqual(["Jogo"]);
  });

  it("adds a display-name to a layer that has none", () => {
    const source = corne.replace('            display-name = "Game";\n', "");
    const result = changed(() => {}, source);
    expect(result.text).toBe(corne);
  });

  it("writes studio, bluetooth, output and pointing bindings", () => {
    const line = (ref: string, p1 = 0, p2 = 0) =>
      lineChanges(set(4, 1, ref, p1, p2).text)[0][1];
    expect(line("bt", 3, 2)).toContain("&bt BT_SEL 2");
    expect(line("bt", 0)).toContain("&bt BT_CLR ");
    expect(line("out", 2)).toContain("&out OUT_BLE");
    expect(line("mkp", 4)).toContain("&mkp MB3");
    expect(line("studio_unlock")).toContain("&studio_unlock");
    expect(line("none")).toContain("&none");
  });

  it("keeps CRLF line endings", () => {
    const source = corne.replace(/\n/g, "\r\n");
    const state = fixtureState();
    state.layers[0].bindings[1].param1 = code("Z");
    const { text } = syncKeymap(source, state);
    expect(text).toBe(source.replace("&kp Q", "&kp Z"));
  });

  it("is not confused by comments with &kp, // art or braces", () => {
    const source = corne.replace(
      "bindings = <\n",
      "bindings = < // &kp A };\n/* &mo 9 { bindings = <&kp B>; } */\n",
    );
    expect(syncKeymap(source, fixtureState()).changed).toBe(false);
    const result = changed((s) => {
      s.layers[0].bindings[1].param1 = code("Z");
    }, source);
    expect(result.text).toBe(source.replace("&kp Q ", "&kp Z "));
  });

  it("resolves #defines and follows the file spelling", () => {
    const source = corne
      .replace("&lt { tap", "#define UPPER 2\n#define LOWER 3\n&lt { tap")
      .replace("&lt 2 SPACE", "&lt UPPER SPACE");
    expect(syncKeymap(source, fixtureState()).changed).toBe(false);
    const { text } = changed((s) => {
      s.layers[0].bindings[37].param1 = 3;
    }, source);
    expect(text).toContain("&lt 3 SPACE");
  });
});

describe("refusals", () => {
  const run = (change: (s: KeyboardState) => void, source = corne) => {
    const state = fixtureState();
    change(state);
    return refusal(() => syncKeymap(source, state));
  };

  it("unknown behavior on the keyboard", () => {
    expect(
      run((s) => {
        s.behaviors[99] = "Tap Dance X";
        s.layers[0].bindings[1].behaviorId = 99;
      }),
    ).toContain('unknown behavior "Tap Dance X"');
    expect(run((s) => (s.layers[0].bindings[1].behaviorId = 0))).toContain(
      "unknown behavior (id 0)",
    );
  });

  it("unknown behavior in the file", () => {
    expect(run(() => {}, corne.replace("&kp Q", "&foo Q"))).toContain(
      'unknown behavior "&foo"',
    );
  });

  it("unknown keycode on the keyboard or in the file", () => {
    expect(
      run((s) => (s.layers[0].bindings[1].param1 = usage(0xfff))),
    ).toContain("unknown keycode or value for &kp (0x70fff)");
    expect(run(() => {}, corne.replace("&kp Q", "&kp NOPE"))).toContain(
      'unknown keycode or value "NOPE"',
    );
  });

  it("wrong number of bindings or parameters", () => {
    expect(run((s) => s.layers[2].bindings.pop())).toContain(
      'layer "Upper" has 42 bindings in the file and 41 on the keyboard',
    );
    expect(run(() => {}, corne.replace("&kp Q", "&kp Q W"))).toContain(
      "unknown behavior",
    );
  });

  it("added, removed or reordered layers", () => {
    expect(run((s) => s.layers.pop())).toContain("4 layers");
    expect(
      run((s) => {
        [s.layers[1], s.layers[2]] = [s.layers[2], s.layers[1]];
      }),
    ).toContain("reordered or replaced on the keyboard (order is now 1, 3, 2");
  });

  it("ambiguous behavior names, conditionals and missing keymap", () => {
    expect(
      run(
        () => {},
        corne.replace(
          "    behaviors {\n",
          '    behaviors {\n x: x { compatible = "zmk,behavior-mod-morph"; #binding-cells = <0>; display-name = "Key Press"; };\n',
        ),
      ),
    ).toContain('more than one behavior is called "Key Press"');
    expect(run(() => {}, `#ifdef FOO\n#endif\n${corne}`)).toContain("#ifdef");
    expect(run(() => {}, "/ { };")).toContain("zmk,keymap");
  });

  it("reports every problem it finds in the bindings", () => {
    const message = run((s) => {
      s.layers[0].bindings[1].behaviorId = 0;
      s.layers[1].bindings[1].behaviorId = 0;
    });
    expect(message.split("\n")).toHaveLength(2);
  });
});

describe("keycode table", () => {
  it("round-trips every entry", () => {
    expect(KEYCODES.size).toBeGreaterThan(600);
    for (const [name, value] of KEYCODES) {
      const written = keycodeName(value);
      expect(written, name).toBeDefined();
      expect(KEYCODES.get(written!), name).toBe(value);
    }
  });

  it("round-trips every entry through a keymap", () => {
    const list = [...KEYCODES.entries()];
    const source = (tokens: string[]) =>
      `/ { keymap { compatible = "zmk,keymap"; l { bindings = <${tokens
        .map((t) => `&kp ${t}`)
        .join(" ")}>; }; }; };`;
    const state: KeyboardState = {
      behaviors,
      physicalLayouts: fixtureState().physicalLayouts,
      layers: [
        {
          id: 0,
          name: "",
          bindings: list.map(([, v]) => ({
            behaviorId: id("kp"),
            param1: v,
            param2: 0,
          })),
        },
      ],
    };
    const same = source(list.map(([n]) => n));
    expect(syncKeymap(same, state).changed).toBe(false);
    const rewritten = syncKeymap(source(list.map(() => "A")), state).text;
    expect(syncKeymap(rewritten, state).changed).toBe(false);
  });

  it("treats aliases and usage page 0 as equal", () => {
    expect(KEYCODES.get("N1")).toBe(KEYCODES.get("NUMBER_1"));
    expect(KEYCODES.get("SEMI")).toBe(KEYCODES.get("SEMICOLON"));
    expect(normalizeUsage(4)).toBe(KEYCODES.get("A"));
  });
});

/** A layout from the generated table, as the keyboard would report it. */
const reported = (file: string) => {
  const { name, keys } = zmkLayouts.find((l) => l.file === file)!;
  return {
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
  };
};

describe("syncKeymap with the Corne physical layouts", () => {
  // Position map "five" of ZMK's 5column.dtsi: entry m is the index in the
  // 5 Column layout of the key at position m of the file.
  const five = [
    [36, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 37],
    [38, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 39],
    [40, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 41],
    [30, 31, 32, 33, 34, 35],
  ].flat();
  const layouts = [
    reported("foostan/corne/6column"),
    reported("foostan/corne/5column"),
  ];

  function fiveColumnState(): KeyboardState {
    const state = fixtureState();
    return {
      ...state,
      physicalLayouts: { activeLayoutIndex: 1, layouts },
      layers: state.layers.map((layer) => {
        const bindings = [...layer.bindings];
        five.forEach((index, position) => {
          bindings[index] = layer.bindings[position];
        });
        return { ...layer, bindings };
      }),
    };
  }

  function change(index: number, token: string) {
    const state = fiveColumnState();
    state.layers[0].bindings[index] = {
      behaviorId: id("kp"),
      param1: code(token),
      param2: 0,
    };
    const result = syncKeymap(corne, state);
    expect(syncKeymap(result.text, state).changed).toBe(false);
    return result;
  }

  /** Position in the file of the single binding of layer Main that differs. */
  function changedPosition(text: string) {
    const main = (source: string) =>
      source
        .match(/display-name = "Main";[\s\S]*?bindings = <([^;]*)>;/)![1]
        .split("&")
        .slice(1);
    const after = main(text);
    return main(corne).flatMap((binding, i) =>
      binding.trim() === after[i].trim() ? [] : [i],
    );
  }

  it("changes nothing with 5 Column active", () => {
    const result = syncKeymap(corne, fiveColumnState());
    expect(result.changed).toBe(false);
    expect(result.text).toBe(corne);
  });

  it.each([
    [0, 1, ["Q", "Z"]],
    [36, 0, ["TAB", "Z"]],
    [39, 23, ["BSPC", "Z"]],
  ])(
    "writes selected key %i to file position %i",
    (index, position, tokens) => {
      const result = change(index, "Z");
      expect(changedPosition(result.text)).toEqual([position]);
      expect(result.changedLayers).toEqual(["Main"]);
      if (index === 0) expect(tokenChanges(result.text)).toEqual([tokens]);
    },
  );

  it("writes the first thumb key to file position 36", () => {
    expect(changedPosition(change(30, "Z").text)).toEqual([36]);
  });

  it("recognizes layouts reported without rotation", () => {
    const state = fiveColumnState();
    state.physicalLayouts.layouts = layouts.map((layout) => ({
      ...layout,
      keys: layout.keys.map((k) => ({ ...k, r: 0, rx: 0, ry: 0 })),
    }));
    expect(syncKeymap(corne, state).changed).toBe(false);
  });

  it("uses file order with 6 Column active", () => {
    const state = fixtureState();
    state.physicalLayouts = { activeLayoutIndex: 0, layouts };
    expect(syncKeymap(corne, state).changed).toBe(false);
  });

  it("numbers problem keys by their position in the file", () => {
    const state = fiveColumnState();
    state.layers[0].bindings[30].behaviorId = 999;
    const message = refusal(() => syncKeymap(corne, state));
    expect(message).toContain('layer "Main", key 37');
    expect(message).not.toContain("physical layout");
  });
});

describe("display-name ahead of the firmware", () => {
  const source = corne
    .replace(
      "lsft: left_shift_positional {",
      'lsft: left_shift_positional {\n            display-name = "Left Shift Positional";',
    )
    .replace(
      "rsft: right_shift_positional {",
      'rsft: right_shift_positional {\n            display-name = "Right Shift Positional";',
    );

  it("matches the node name the old firmware reports", () => {
    expect(syncKeymap(source, fixtureState()).changed).toBe(false);
    const away = changed((s) => {
      s.layers[0].bindings[25] = {
        behaviorId: id("kp"),
        param1: code("Z"),
        param2: 0,
      };
    }, source);
    expect(away.text).not.toContain("&lsft LEFT_SHIFT Z");
    const back = syncKeymap(away.text, fixtureState());
    expect(back.text).toContain("&lsft LEFT_SHIFT Z");
  });

  it("prefers a display-name over another behavior's node name", () => {
    const state = fixtureState();
    const taken = source.replace(
      '"Right Shift Positional"',
      '"left_shift_positional"',
    );
    state.layers[0].bindings[1] = {
      behaviorId: id("lsft"),
      param1: code("LEFT_SHIFT"),
      param2: code("Q"),
    };
    expect(syncKeymap(taken, state).text).toContain("&rsft LEFT_SHIFT Q");
  });

  it("still refuses a name nothing has, and two behaviors with one", () => {
    const state = fixtureState();
    state.behaviors = { ...state.behaviors, [id("lsft")]: "gone" };
    expect(() => syncKeymap(source, state)).toThrow(ConversionError);
    const twice = source.replace(
      '"Right Shift Positional"',
      '"Left Shift Positional"',
    );
    state.behaviors[id("lsft")] = "Left Shift Positional";
    expect(() => syncKeymap(twice, state)).toThrow(ConversionError);
  });
});
