// Reads the parts of a .keymap (devicetree source) that the sync needs, keeping
// source offsets so that edits can be made in place.

import { ConversionError } from "./errors";

export interface Token {
  text: string;
  start: number;
  end: number;
}

export interface Statement {
  /** Source offset where the statement begins. */
  start: number;
  /** Source offset just past the statement, its `;` included. */
  end: number;
  /** Words before `=`, `{` or `;`. */
  head: Token[];
}

export interface Property extends Statement {
  name: string;
  /** Tokens after `=`, without the terminating `;`. */
  value: Token[];
}

export interface Node extends Statement {
  name: string;
  label?: string;
  /** `&label { ... }` */
  isOverride: boolean;
  properties: Property[];
  children: Node[];
  /** Source offset of the closing `}`. */
  close: number;
  /** Statements that are neither a node nor a property, e.g. macro calls. */
  others: Statement[];
}

export interface ParsedKeymap {
  root: Node;
  /** Object-like `#define`s. */
  defines: Map<string, string>;
}

const PUNCTUATION = new Set(["{", "}", ";", "=", ",", "<", ">", "[", "]"]);

/** Blanks comments, keeping offsets and line breaks. */
export function stripComments(source: string): string {
  return source.replace(
    /"(?:\\.|[^"\\\n])*"|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g,
    (match) => (match[0] === '"' ? match : match.replace(/[^\r\n]/g, " ")),
  );
}

/** Records `#define`s and blanks preprocessor lines. */
function preprocess(source: string) {
  const defines = new Map<string, string>();
  const problems: string[] = [];
  const text = source.replace(
    /^[ \t]*#[ \t]*(include|define|undef|ifdef|ifndef|if|elif|else|endif)\b((?:\\\r?\n|[^\n])*)/gm,
    (match, directive: string, rest: string) => {
      if (directive === "define") {
        const body = rest.replace(/\\\r?\n/g, " ");
        const object = body.match(/^\s+(\w+)(?:\s+([\s\S]*?))?\s*$/);
        if (object) defines.set(object[1], object[2] ?? "");
      } else if (directive !== "include") {
        problems.push(
          `the keymap uses #${directive}, so its contents cannot be read with certainty`,
        );
      }
      return match.replace(/[^\r\n]/g, " ");
    },
  );
  if (problems.length) throw new ConversionError([...new Set(problems)]);
  return { text, defines };
}

function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i + 1;
  }
  throw new ConversionError(["the keymap has an unbalanced parenthesis"]);
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const pattern =
    /\s+|"(?:\\.|[^"\\\n])*"|[{};=,<>[\]]|[^\s{};=,<>[\]"()]+|./gy;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const start = match.index;
    let end = pattern.lastIndex;
    const first = match[0][0];
    if (/\s/.test(first)) continue;
    if (first === ")") {
      throw new ConversionError(["the keymap has an unbalanced parenthesis"]);
    }
    const isWord = first !== '"' && !PUNCTUATION.has(first);
    if (isWord) {
      // `LS(A)`, `(MOD_LSFT|MOD_RSFT)` and `ZMK_MACRO(...)` are one token.
      if (first === "(") end = closingParen(text, start);
      else if (text[end] === "(") end = closingParen(text, end);
      pattern.lastIndex = end;
    }
    tokens.push({ text: text.slice(start, end), start, end });
  }
  return tokens;
}

function emptyNode(name: string, start: number, head: Token[]): Node {
  return {
    name,
    start,
    end: start,
    close: start,
    head,
    isOverride: false,
    properties: [],
    children: [],
    others: [],
  };
}

export function parseKeymap(source: string): ParsedKeymap {
  const { text, defines } = preprocess(stripComments(source));
  const tokens = tokenize(text);
  const root = emptyNode("", 0, []);
  root.end = root.close = source.length;
  const stack = [root];
  const statement = (words: Token[], end = words[words.length - 1].end) => ({
    start: words[0].start,
    end,
    head: words,
  });
  let head: Token[] = [];

  const unreadable = (what: string) =>
    new ConversionError([`the keymap could not be parsed: ${what}`]);

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const parent = stack[stack.length - 1];

    if (token.text === "{") {
      const words = head
        .map((t) => t.text)
        .filter((w) => !w.startsWith("/omit"));
      if (!words.length) throw unreadable("a node without a name");
      const node = emptyNode(words[words.length - 1], head[0].start, head);
      const label = words.find((w) => w.endsWith(":"));
      if (label) node.label = label.slice(0, -1);
      node.isOverride = node.name.startsWith("&");
      parent.children.push(node);
      stack.push(node);
      head = [];
    } else if (token.text === "}") {
      if (stack.length === 1) throw unreadable("an unmatched }");
      if (head.length) parent.others.push(statement(head));
      stack.pop();
      head = [];
      parent.close = token.start;
      parent.end = token.end;
      if (tokens[i + 1]?.text === ";") parent.end = tokens[++i].end;
    } else if (token.text === "=") {
      const name = head.map((t) => t.text).join("");
      const value: Token[] = [];
      let depth = 0;
      for (i++; i < tokens.length; i++) {
        const t = tokens[i];
        if (t.text === "<") depth++;
        else if (t.text === ">") depth--;
        else if (depth === 0 && t.text === ";") break;
        else if (depth === 0 && (t.text === "{" || t.text === "}")) {
          throw unreadable(`property "${name}" is missing its ;`);
        }
        value.push(t);
      }
      if (i === tokens.length || !head.length) {
        throw unreadable(`property "${name}" is incomplete`);
      }
      parent.properties.push({
        name,
        value,
        ...statement(head, tokens[i].end),
      });
      head = [];
    } else if (token.text === ";") {
      if (head.length) {
        const first = head[0].text;
        if (first.startsWith("/delete-")) {
          throw new ConversionError([
            `the keymap uses ${first}, which is not supported`,
          ]);
        }
        // `/dts-v1/;`, boolean properties and macro calls
        parent.others.push(statement(head, token.end));
        head = [];
      }
    } else {
      // A macro call may stand on its own, without a `;`.
      if (head.length === 1 && /^\w+\([\s\S]*\)$/.test(head[0].text)) {
        parent.others.push(statement(head));
        head = [];
      }
      head.push(token);
    }
  }

  if (stack.length !== 1) throw unreadable("a node is not closed");
  if (head.length) root.others.push(statement(head));
  return { root, defines };
}

export function* walk(node: Node): Generator<Node> {
  yield node;
  for (const child of node.children) yield* walk(child);
}

export function property(node: Node, name: string): Property | undefined {
  return [...node.properties].reverse().find((p) => p.name === name);
}

/** The string value of a property, if it is a single plain string. */
export function stringValue(node: Node, name: string): string | undefined {
  const prop = property(node, name);
  if (!prop) return undefined;
  const [token, ...rest] = prop.value;
  if (rest.length || !token?.text.startsWith('"')) {
    throw new ConversionError([`property "${name}" is not a plain string`]);
  }
  return token.text.slice(1, -1).replace(/\\(.)/g, (_, c) => {
    if (c !== '"' && c !== "\\") {
      throw new ConversionError([`unsupported escape in "${name}"`]);
    }
    return c;
  });
}

/** The tokens inside all `< >` groups of a property. */
export function cellTokens(prop: Property): Token[] {
  return prop.value.filter((t) => !["<", ">", ","].includes(t.text));
}
