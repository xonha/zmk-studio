import type {
  BehaviorBindingParametersSet,
  BehaviorParameterValueDescription,
} from "@zmkfirmware/zmk-studio-ts-client/behaviors";

export type FunctionKind = "key" | "layer";

export function functionKind(
  values: BehaviorParameterValueDescription[] | undefined
): FunctionKind | undefined {
  if (values?.some((v) => v.layerId)) return "layer";
  if (values?.some((v) => v.hidUsage)) return "key";
  return undefined;
}

/**
 * Whether a behavior has two functions, as Mod-Tap and Layer-Tap do. The
 * firmware takes the hold as the first parameter and the tap as the second.
 */
export const isHoldTap = (metadata: BehaviorBindingParametersSet[]) =>
  metadata.length === 1 &&
  functionKind(metadata[0].param1) !== undefined &&
  functionKind(metadata[0].param2) !== undefined;
