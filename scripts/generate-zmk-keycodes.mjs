// Generates src/github/zmkKeycodes.json from ZMK's dt-bindings headers.
//
//   node scripts/generate-zmk-keycodes.mjs <path to a zmk v0.3 checkout>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const zmk = process.argv[2];
if (!zmk) {
  console.error("usage: generate-zmk-keycodes.mjs <zmk checkout>");
  process.exit(1);
}

const defines = new Map();
for (const header of ["hid_usage_pages.h", "hid_usage.h", "keys.h"]) {
  const source = readFileSync(
    join(zmk, "app/include/dt-bindings/zmk", header),
    "utf8",
  )
    .replace(/\\\r?\n/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, "");

  for (const [, name, body] of source.matchAll(
    /^[ \t]*#define[ \t]+(\w+)[ \t]+(\S.*?)[ \t]*$/gm,
  )) {
    defines.set(name, { body, header });
  }
}

const MODS = { LC: 1, LS: 2, LA: 4, LG: 8, RC: 16, RS: 32, RA: 64, RG: 128 };

function evaluate(expression, seen = new Set()) {
  const text = expression.trim();
  if (/^(0x[0-9a-f]+|\d+)$/i.test(text)) return Number(text);

  const call = text.match(/^(\w*)\s*\(([\s\S]*)\)$/);
  if (call) {
    const [, fn, inner] = call;
    if (fn === "") return evaluate(inner, seen);
    if (fn === "ZMK_HID_USAGE") {
      const [page, id] = inner.split(",").map((a) => evaluate(a, seen));
      return ((page << 16) | id) >>> 0;
    }
    if (fn in MODS) {
      return ((MODS[fn] << 24) | evaluate(inner, seen)) >>> 0;
    }
  }

  const define = defines.get(text);
  if (define && !seen.has(text)) {
    return evaluate(define.body, new Set([...seen, text]));
  }

  throw new Error(`cannot evaluate "${expression}"`);
}

// Definition order is kept: the first name of a value is the one written back.
const table = {};
for (const [name, { header }] of defines) {
  if (header !== "keys.h") continue;
  table[name] = evaluate(name);
}

const out = new URL("../src/github/zmkKeycodes.json", import.meta.url);
writeFileSync(out, JSON.stringify(table, null, 2) + "\n");
console.log(`wrote ${Object.keys(table).length} keycodes`);
