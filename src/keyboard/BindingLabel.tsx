import type {
  GetBehaviorDetailsResponse,
} from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import type {
  BehaviorBinding,
  Layer,
} from "@zmkfirmware/zmk-studio-ts-client/keymap";

import {
  hid_usage_get_label,
  hid_usage_page_and_id_from_usage,
} from "../hid-usages";
import { functionKind, type FunctionKind } from "../behaviors/holdTap";
import { HidUsageLabel } from "./HidUsageLabel";

const layerName = (layers: Layer[], id: number) => {
  const index = layers.findIndex((l) => l.id === id);
  return index < 0 ? `L${id}` : layers[index].name || `L${index}`;
};

function textOf(kind: FunctionKind, value: number, layers: Layer[]) {
  if (kind === "layer") return layerName(layers, value);
  const [page, id] = hid_usage_page_and_id_from_usage(value);
  return hid_usage_get_label(page & 0xff, id)?.replace(/^Keyboard /, "") ?? "";
}

/**
 * How to draw a binding. Behaviors with two functions, such as Mod-Tap and
 * Layer-Tap, take the hold as their first parameter and the tap as the second.
 */
export function describeBinding(
  binding: BehaviorBinding,
  behavior: GetBehaviorDetailsResponse | undefined,
  layers: Layer[]
) {
  const name = behavior?.displayName || "Unknown";
  const set =
    behavior?.metadata.length === 1 ? behavior.metadata[0] : undefined;
  const first = functionKind(set?.param1);
  const second = functionKind(set?.param2);

  if (first && second) {
    const hold = textOf(first, binding.param1, layers);
    const tap = textOf(second, binding.param2, layers);
    return {
      header: undefined,
      children: (
        <span
          className="flex justify-center items-center w-full h-full"
          title={`${name}: tap ${tap}, hold ${hold}`}
        >
          <span className="-translate-y-1">
            {second === "layer" ? (
              tap
            ) : (
              <HidUsageLabel hid_usage={binding.param2} />
            )}
          </span>
          <span className="absolute bottom-1 inset-x-0.5 text-[0.5rem] leading-tight text-center truncate opacity-80">
            {hold}
          </span>
        </span>
      ),
    };
  }

  if (first === "layer") {
    const layer = layerName(layers, binding.param1);
    return {
      header: name,
      children: (
        <span
          className="px-0.5 text-[0.75rem] truncate"
          title={`${name}: ${layer}`}
        >
          {layer}
        </span>
      ),
    };
  }

  return {
    header: name,
    children: <HidUsageLabel hid_usage={binding.param1} />,
  };
}
