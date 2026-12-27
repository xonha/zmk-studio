// Modified from upstream ZMK Studio by the unofficial plu.nz fork.
import {
  BehaviorBindingParametersSet,
  BehaviorParameterValueDescription,
} from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import { ParameterValuePicker } from "./ParameterValuePicker";
import { validateValue } from "./parameters";
import { isHoldTap } from "./holdTap";

const rename = (values: BehaviorParameterValueDescription[], name: string) =>
  values.map((v) => ({ ...v, name: v.layerId ? `${name} layer` : name }));

export interface BehaviorParametersPickerProps {
  param1?: number;
  param2?: number;
  metadata: BehaviorBindingParametersSet[];
  layers: { id: number; name: string }[];
  onParam1Changed: (value?: number) => void;
  onParam2Changed: (value?: number) => void;
}

export const BehaviorParametersPicker = ({
  param1,
  param2,
  metadata,
  layers,
  onParam1Changed,
  onParam2Changed,
}: BehaviorParametersPickerProps) => {
  const holdTap = isHoldTap(metadata);
  const param1Values = metadata.flatMap((m) => m.param1);
  const namedParam1Values = holdTap
    ? rename(param1Values, "Hold")
    : param1Values;

  if (param1 === undefined) {
    return (
      <div>
        <ParameterValuePicker
          values={namedParam1Values}
          onValueChanged={onParam1Changed}
          layers={layers}
        />
      </div>
    );
  } else {
    const set = metadata.find((s) =>
      validateValue(
        layers.map((l) => l.id),
        param1,
        s.param1
      )
    );
    return (
      <>
        <ParameterValuePicker
          values={namedParam1Values}
          value={param1}
          layers={layers}
          onValueChanged={onParam1Changed}
        />
        {(set?.param2?.length || 0) > 0 && (
          <ParameterValuePicker
            values={holdTap ? rename(set!.param2, "Tap") : set!.param2}
            value={param2}
            layers={layers}
            onValueChanged={onParam2Changed}
          />
        )}
      </>
    );
  }
};
