import type { PhysicalLayout } from "@zmkfirmware/zmk-studio-ts-client/keymap";

export interface MiniKeyboardProps {
  layout: PhysicalLayout;
  position: number;
}

/** The shape of the keyboard, without labels, with one key marked. */
export const MiniKeyboard = ({ layout, position }: MiniKeyboardProps) => {
  const keys = layout.keys.map((k) => ({
    x: k.x / 100,
    y: k.y / 100,
    width: k.width / 100,
    height: k.height / 100,
    r: (k.r || 0) / 100,
    rx: (k.rx || 0) / 100,
    ry: (k.ry || 0) / 100,
  }));

  // Where the corners end up once rotated.
  const corners = keys.flatMap(({ x, y, width, height, r, rx, ry }) => {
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

  return (
    <svg
      role="img"
      aria-label={`Key ${position + 1} of ${keys.length}`}
      className="min-w-0 w-48 max-h-24"
      viewBox={`${left} ${top} ${Math.max(...xs) - left} ${Math.max(...ys) - top}`}
    >
      {keys.map(({ x, y, width, height, r, rx, ry }, i) => (
        <rect
          key={i}
          x={x + 0.05}
          y={y + 0.05}
          width={width - 0.1}
          height={height - 0.1}
          rx={0.1}
          transform={r ? `rotate(${r} ${rx} ${ry})` : undefined}
          className={
            i === position
              ? "fill-primary"
              : "fill-[color:color-mix(in_srgb,currentColor_22%,transparent)]"
          }
        />
      ))}
    </svg>
  );
};
