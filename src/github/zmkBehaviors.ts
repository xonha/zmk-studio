// Built-in behaviors of ZMK v0.3 (app/dts/behaviors/*.dtsi) and the constants
// of app/include/dt-bindings/zmk.

/** What a parameter cell holds, which decides how a value is spelled. */
export type ParamKind =
  | "key"
  | "layer"
  | "bt"
  | "out"
  | "rgb"
  | "ext_power"
  | "backlight"
  | "mouse"
  | "move"
  | "scroll"
  | "value";

export interface BehaviorDef {
  /** Devicetree label, as used after `&`. */
  ref: string;
  /** The name the firmware reports over the Studio protocol. */
  displayName: string;
  /**
   * The name of a node of the file, which is what firmware built before the
   * node had a display-name reports.
   */
  nodeName?: string;
  /** `#binding-cells` */
  cells: number;
  kinds: ParamKind[];
}

function def(
  ref: string,
  displayName: string,
  ...kinds: ParamKind[]
): BehaviorDef {
  return { ref, displayName, cells: kinds.length, kinds };
}

// A behavior without a display-name reports its node name.
export const BUILTIN_BEHAVIORS: ReadonlyArray<BehaviorDef> = [
  def("kp", "Key Press", "key"),
  def("kt", "Key Toggle", "key"),
  def("trans", "Transparent"),
  def("none", "None"),
  def("mt", "Mod-Tap", "key", "key"),
  def("lt", "Layer-Tap", "layer", "key"),
  def("gresc", "Grave/Escape"),
  def("sk", "Sticky Key", "key"),
  def("sl", "Sticky Layer", "layer"),
  def("mo", "Momentary Layer", "layer"),
  def("tog", "Toggle Layer", "layer"),
  def("to", "To Layer", "layer"),
  def("sys_reset", "Reset"),
  def("bootloader", "Bootloader"),
  def("rgb_ug", "Underglow", "rgb", "value"),
  def("bt", "Bluetooth", "bt", "value"),
  def("ext_power", "External Power", "ext_power"),
  def("out", "Output Selection", "out"),
  def("caps_word", "Caps Word"),
  def("key_repeat", "Key Repeat"),
  def("bl", "Backlight", "backlight", "value"),
  def("soft_off", "z_so_off"),
  def("studio_unlock", "Studio Unlock"),
  def("mkp", "Mouse Key Press", "mouse"),
  def("mmv", "mouse_move", "move"),
  def("msc", "mouse_scroll", "scroll"),
];

/** Constants that name the first cell of a command behavior. */
export const COMMANDS: Partial<Record<ParamKind, Record<number, string>>> = {
  bt: {
    0: "BT_CLR",
    1: "BT_NXT",
    2: "BT_PRV",
    3: "BT_SEL",
    4: "BT_CLR_ALL",
    5: "BT_DISC",
  },
  out: { 0: "OUT_TOG", 1: "OUT_USB", 2: "OUT_BLE" },
  rgb: {
    0: "RGB_TOG",
    1: "RGB_ON",
    2: "RGB_OFF",
    3: "RGB_HUI",
    4: "RGB_HUD",
    5: "RGB_SAI",
    6: "RGB_SAD",
    7: "RGB_BRI",
    8: "RGB_BRD",
    9: "RGB_SPI",
    10: "RGB_SPD",
    11: "RGB_EFF",
    12: "RGB_EFR",
  },
  ext_power: { 0: "EP_OFF", 1: "EP_ON", 2: "EP_TOG" },
  backlight: {
    0: "BL_ON",
    1: "BL_OFF",
    2: "BL_TOG",
    3: "BL_INC",
    4: "BL_DEC",
    5: "BL_CYCLE",
    6: "BL_SET",
  },
};

/** Commands written with an argument; the others imply a second cell of 0. */
export const COMMANDS_WITH_ARGUMENT = new Set(["BT_SEL", "BT_DISC", "BL_SET"]);

export const MOUSE_BUTTONS: Record<string, number> = {
  MB1: 1,
  MB2: 2,
  MB3: 4,
  MB4: 8,
  MB5: 16,
};

const MOUSE_ALIASES: Record<string, number> = { LCLK: 1, RCLK: 2, MCLK: 4 };

export const moveX = (x: number) => ((x & 0xffff) << 16) >>> 0;
export const moveY = (y: number) => (y & 0xffff) >>> 0;

export function pointingConstants(move: number, scroll: number) {
  return {
    move: {
      MOVE_UP: moveY(-move),
      MOVE_DOWN: moveY(move),
      MOVE_LEFT: moveX(-move),
      MOVE_RIGHT: moveX(move),
    },
    scroll: {
      SCRL_UP: moveY(scroll),
      SCRL_DOWN: moveY(-scroll),
      SCRL_LEFT: moveX(-scroll),
      SCRL_RIGHT: moveX(scroll),
    },
  };
}

/** Constant name to the cells it expands to. */
export function constantCells(
  move: number,
  scroll: number,
): Map<string, number[]> {
  const constants = new Map<string, number[]>();
  for (const [kind, names] of Object.entries(COMMANDS)) {
    for (const [value, name] of Object.entries(names)) {
      const twoCells = kind === "bt" || kind === "rgb" || kind === "backlight";
      constants.set(
        name,
        twoCells && !COMMANDS_WITH_ARGUMENT.has(name)
          ? [Number(value), 0]
          : [Number(value)],
      );
    }
  }
  const pointing = pointingConstants(move, scroll);
  for (const [name, value] of Object.entries({
    ...MOUSE_BUTTONS,
    ...MOUSE_ALIASES,
    ...pointing.move,
    ...pointing.scroll,
  })) {
    constants.set(name, [value]);
  }
  return constants;
}
