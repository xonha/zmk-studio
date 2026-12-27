// Generates src/github/zmkLayouts.json from ZMK's shared physical layouts and
// their position maps.
//
//   node scripts/generate-zmk-layouts.mjs <path to a zmk v0.3 checkout>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const zmk = process.argv[2];
if (!zmk) {
  console.error("usage: generate-zmk-layouts.mjs <zmk checkout>");
  process.exit(1);
}

const root = join(zmk, "app/dts/layouts");
const sources = readdirSync(root, { recursive: true })
  .filter((file) => file.endsWith(".dtsi"))
  .sort()
  .map((file) => ({
    file,
    source: readFileSync(join(root, file), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\/\/.*$/gm, ""),
  }));

const numbers = (text) => (text.match(/-?\d+/g) ?? []).map(Number);

const layouts = new Map();
const groups = new Map();
const entries = [];

for (const { file, source } of sources) {
  for (const [, label, body] of source.matchAll(
    /(\w+):\s*\w+\s*\{(\s*compatible = "zmk,physical-layout";[^{}]*)\}/g,
  )) {
    const name = body.match(/display-name = "([^"]*)"/)[1];
    const keys = [...body.matchAll(/&key_physical_attrs([^>]*)>/g)].map(
      ([, cells]) => {
        const [w, h, x, y, r, rx, ry] = numbers(cells);
        return [w, h, x, y, r, rx, ry];
      },
    );
    layouts.set(label, { file: file.replace(/\.dtsi$/, ""), name, keys });
  }

  for (const [, label, body] of source.matchAll(
    /(\w+):\s*\w+\s*\{(\s*compatible = "zmk,physical-layout-position-map";[^{}]*)\}/g,
  )) {
    groups.set(label, /\bcomplete;/.test(body));
  }

  for (const [, group, body] of source.matchAll(
    /&(\w+)\s*\{((?:[^{}]*\{[^{}]*\};)+)\s*\};/g,
  )) {
    for (const [, child] of body.matchAll(/\{([^{}]*)\}/g)) {
      const layout = child.match(/physical-layout = <&(\w+)>/)?.[1];
      const positions = child.match(/positions\s*=([^;]*);/)?.[1];
      if (layout && positions) {
        entries.push({ group, layout, positions: numbers(positions) });
      }
    }
  }
}

for (const { group, layout, positions } of entries) {
  if (!layouts.has(layout) || !groups.has(group)) {
    throw new Error(`position map of ${layout} in ${group} does not resolve`);
  }
  layouts.get(layout).map = { group, complete: groups.get(group), positions };
}

// Nothing may be skipped silently by the patterns above.
const count = (pattern) =>
  sources.reduce(
    (n, { source }) => n + [...source.matchAll(pattern)].length,
    0,
  );
if (
  count(/compatible = "zmk,physical-layout";/g) !== layouts.size ||
  count(/physical-layout = </g) !== entries.length
) {
  throw new Error("some layouts or position maps were not parsed");
}

const out = new URL("../src/github/zmkLayouts.json", import.meta.url);
writeFileSync(
  out,
  `[\n${[...layouts.values()].map((l) => JSON.stringify(l)).join(",\n")}\n]\n`,
);
console.log(`wrote ${layouts.size} layouts, ${entries.length} position maps`);
