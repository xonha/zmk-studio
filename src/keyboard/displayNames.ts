import type { GetBehaviorDetailsResponse } from "@zmkfirmware/zmk-studio-ts-client/behaviors";

type BehaviorMap = Record<number, GetBehaviorDetailsResponse>;

/**
 * The behaviors as they are to be shown, given the display-names the keymap file
 * has for node names the keyboard may still report. A name two behaviors would
 * share is not taken, so that they can be told apart.
 */
export function withDisplayNames(
  behaviors: BehaviorMap,
  names: ReadonlyMap<string, string>,
): BehaviorMap {
  const all = Object.values(behaviors);
  const shown = new Map(
    all.map((b) => [b.id, names.get(b.displayName) ?? b.displayName]),
  );
  // Falling back to a reported name can bring up another clash.
  for (let changed = true; changed; ) {
    changed = false;
    const values = [...shown.values()];
    for (const { id, displayName } of all) {
      const name = shown.get(id)!;
      if (name === displayName) continue;
      if (values.indexOf(name) !== values.lastIndexOf(name)) {
        shown.set(id, displayName);
        changed = true;
      }
    }
  }
  return Object.fromEntries(
    all.map((b) => [b.id, { ...b, displayName: shown.get(b.id)! }]),
  );
}
