import table from "./zmkKeycodes.json";

/** Every name in ZMK v0.3's keys.h, with its encoded HID usage. */
export const KEYCODES: ReadonlyMap<string, number> = new Map(
  Object.entries(table as Record<string, number>),
);

/** Modifier functions of modifiers.h, outermost first. */
export const MODIFIERS: ReadonlyArray<[string, number]> = [
  ["LC", 0x01],
  ["LS", 0x02],
  ["LA", 0x04],
  ["LG", 0x08],
  ["RC", 0x10],
  ["RS", 0x20],
  ["RA", 0x40],
  ["RG", 0x80],
];

const NAMES = new Map<number, string>();
for (const [name, value] of KEYCODES) {
  if (!NAMES.has(value)) NAMES.set(value, name);
}

/** Usage page 0 means the keyboard page to the firmware. */
export function normalizeUsage(value: number): number {
  const usage = value >>> 0;
  return (usage & 0x00ff0000) === 0 ? (usage | 0x00070000) >>> 0 : usage;
}

/** Spells a usage, wrapping it in modifier functions when it has no name. */
export function keycodeName(value: number): string | undefined {
  const usage = normalizeUsage(value);
  const name = NAMES.get(usage);
  if (name !== undefined) return name;

  for (const [fn, bit] of MODIFIERS) {
    const flag = (bit << 24) >>> 0;
    if ((usage & flag) !== 0) {
      const inner = keycodeName((usage & ~flag) >>> 0);
      return inner === undefined ? undefined : `${fn}(${inner})`;
    }
  }
  return undefined;
}
