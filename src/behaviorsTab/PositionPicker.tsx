import { KeyboardEvent } from "react";

import { halfPositions, PickerKey } from "../github/keyPositions";

export interface PositionPickerProps {
  keys: PickerKey[];
  selected: number[];
  onChange: (positions: number[]) => void;
}

const button = "rounded bg-base-300 hover:bg-base-200 px-2 py-1";

/** Picks key positions of the keymap file by clicking them on a drawing. */
export const PositionPicker = ({
  keys,
  selected,
  onChange,
}: PositionPickerProps) => {
  const shown = new Set(keys.map((k) => k.position));
  // Positions this drawing has no key for stay as they are.
  const hidden = selected.filter((p) => !shown.has(p));
  const set = (positions: number[]) =>
    onChange([...hidden, ...positions].sort((a, b) => a - b));
  const toggle = (position: number) =>
    set(
      selected.includes(position)
        ? selected.filter((p) => p !== position && shown.has(p))
        : [...selected.filter((p) => shown.has(p)), position],
    );

  const boxes = keys.map((k) => ({
    ...k,
    x: k.x / 100,
    y: k.y / 100,
    width: k.width / 100,
    height: k.height / 100,
    r: k.r / 100,
    rx: k.rx / 100,
    ry: k.ry / 100,
  }));
  const corners = boxes.flatMap(({ x, y, width, height, r, rx, ry }) => {
    const angle = (r * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    return [
      [x, y],
      [x + width, y],
      [x, y + height],
      [x + width, y + height],
    ].map(([cx, cy]) =>
      r
        ? [
            rx + (cx - rx) * cos - (cy - ry) * sin,
            ry + (cx - rx) * sin + (cy - ry) * cos,
          ]
        : [cx, cy],
    );
  });
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];

  const onKeyDown = (e: KeyboardEvent, position: number) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      toggle(position);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <svg
        role="group"
        aria-label="Key positions"
        className="w-full"
        viewBox={`${left} ${top} ${Math.max(...xs) - left} ${Math.max(...ys) - top}`}
      >
        {boxes.map(({ x, y, width, height, r, rx, ry, position }) => {
          const on = selected.includes(position);
          return (
            <g
              key={position}
              role="checkbox"
              aria-checked={on}
              aria-label={`Position ${position}`}
              tabIndex={0}
              onClick={() => toggle(position)}
              onKeyDown={(e) => onKeyDown(e, position)}
              className="group cursor-pointer outline-none"
              transform={r ? `rotate(${r} ${rx} ${ry})` : undefined}
            >
              <rect
                x={x + 0.04}
                y={y + 0.04}
                width={width - 0.08}
                height={height - 0.08}
                rx={0.12}
                strokeWidth={0.07}
                className={`group-focus-visible:stroke-primary ${
                  on
                    ? "fill-primary"
                    : "fill-[color:color-mix(in_srgb,currentColor_16%,transparent)] group-hover:fill-[color:color-mix(in_srgb,currentColor_30%,transparent)]"
                }`}
              />
              <text
                x={x + width / 2}
                y={y + height / 2}
                fontSize={0.36}
                textAnchor="middle"
                dominantBaseline="central"
                className={on ? "fill-primary-content" : "fill-current"}
              >
                {position}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="flex gap-2 text-[0.75rem]">
        <button
          type="button"
          className={button}
          onClick={() => set(halfPositions(keys, "left"))}
        >
          Left half
        </button>
        <button
          type="button"
          className={button}
          onClick={() => set(halfPositions(keys, "right"))}
        >
          Right half
        </button>
        <button type="button" className={button} onClick={() => set([])}>
          Clear
        </button>
      </div>
      {hidden.length > 0 && (
        <p className="text-[0.75rem]">
          Also set, on keys this layout does not show, and kept:{" "}
          {hidden.join(", ")}
        </p>
      )}
    </div>
  );
};
