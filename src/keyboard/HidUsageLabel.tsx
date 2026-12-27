// Modified from upstream ZMK Studio by the unofficial plu.nz fork.
import {
  Pause,
  Play,
  Sun,
  SunDim,
  Volume1,
  Volume2,
  VolumeX,
  type LucideIcon,
} from "lucide-react";

import {
  hid_usage_get_labels,
  hid_usage_page_and_id_from_usage,
} from "../hid-usages";

export interface HidUsageLabelProps {
  hid_usage: number;
}

// Consumer usages drawn as icons, which take the color of the text.
const CONSUMER_ICONS: Record<number, LucideIcon[]> = {
  0x6f: [Sun],
  0x70: [SunDim],
  0xcd: [Play, Pause],
  0xe2: [VolumeX],
  0xe9: [Volume2],
  0xea: [Volume1],
};

function remove_prefix(s?: string) {
  return s?.replace(/^Keyboard /, "");
}

export const HidUsageLabel = ({ hid_usage }: HidUsageLabelProps) => {
  let [page, id] = hid_usage_page_and_id_from_usage(hid_usage);

  // TODO: Do something with implicit mods!
  page &= 0xff;

  let labels = hid_usage_get_labels(page, id);

  const icons = page === 12 ? CONSUMER_ICONS[id] : undefined;
  if (icons) {
    return (
      <span role="img" aria-label={labels.short} className="flex">
        {icons.map((Icon, i) => (
          <Icon
            key={i}
            aria-hidden
            strokeWidth={1.75}
            className={icons.length > 1 ? "size-[0.9em]" : "size-[1.25em]"}
          />
        ))}
      </span>
    );
  }

  return (
    <span
      className="@[10em]:before:content-[attr(data-long-content)] @[6em]:before:content-[attr(data-med-content)] before:content-[attr(aria-label)]"
      aria-label={remove_prefix(labels.short)}
      data-med-content={remove_prefix(labels.med || labels.short)}
      data-long-content={remove_prefix(
        labels.long || labels.med || labels.short
      )}
    />
  );
};
