import {
  hid_usage_from_page_and_id,
  hid_usage_get_labels,
  hid_usage_page_get_ids,
} from "../hid-usages";
import { MODIFIERS } from "./draft";

export interface Option {
  value: number;
  short: string;
  long?: string;
  /** Other names to find it by. */
  also?: string[];
}

const stripPrefix = (s: string) => s.replace(/^Keyboard /, "");

function pageOptions(page: number, min: number, max: number): Option[] {
  return (hid_usage_page_get_ids(page)?.UsageIds ?? [])
    .filter(
      ({ Id }) =>
        (Id >= min && Id <= (max || Number.MAX_SAFE_INTEGER)) ||
        // The modifier keys sit above the last ordinary key of the keyboard.
        (page === 7 && Id >= 0xe0 && Id <= 0xe7),
    )
    .map(({ Id, Name }) => {
      const labels = hid_usage_get_labels(page, Id);
      const name = stripPrefix(Name);
      const short = stripPrefix(labels.short ?? Name);
      return {
        value: hid_usage_from_page_and_id(page, Id),
        short,
        long: stripPrefix(labels.long ?? labels.med ?? Name),
        also: [name, stripPrefix(labels.med ?? short)],
      };
    });
}

export const usageOptions = (
  keyboardMax: number,
  consumerMax: number,
): Option[] => [
  ...pageOptions(7, 4, keyboardMax),
  ...pageOptions(12, 0, consumerMax),
];

const fold = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/** Matches, best first: the exact label, then a prefix, then anywhere. */
export function searchOptions(options: Option[], query: string): Option[] {
  const q = fold(query);
  if (!q) return options;

  const rank = ({ short, long, also }: Option) => {
    const names = [short, long ?? "", ...(also ?? [])].map(fold);
    if (names[0] === q) return 0;
    if (names.includes(q)) return 1;
    if (names.some((n) => n.startsWith(q))) return 2;
    return names.some((n) => n.includes(q)) ? 3 : undefined;
  };

  return options
    .map((option) => ({ option, score: rank(option) }))
    .filter((r) => r.score !== undefined)
    .sort((a, b) => a.score! - b.score!)
    .map((r) => r.option);
}

/** The one name a field shows: "Z", or "R Alt + Q" with implicit modifiers. */
export const optionLabel = ({ short, long }: Option, mods = 0) =>
  [
    ...MODIFIERS.filter((m) => mods & m.flag).map((m) => m.label),
    long || short,
  ].join(" + ");
