export interface DiffLine {
  type: "same" | "add" | "remove" | "gap";
  text: string;
}

/** Line diff by longest common subsequence, with unchanged runs collapsed. */
export function diffLines(
  before: string,
  after: string,
  context = 2,
): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const n = endA - start;
  const m = endB - start;
  const length = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      length[i][j] =
        a[start + i] === b[start + j]
          ? length[i + 1][j + 1] + 1
          : Math.max(length[i + 1][j], length[i][j + 1]);
    }
  }

  const lines: DiffLine[] = a
    .slice(0, start)
    .map((text) => ({ type: "same", text }));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      lines.push({ type: "same", text: a[start + i] });
      i++;
      j++;
    } else if (i < n && (j === m || length[i + 1][j] >= length[i][j + 1])) {
      lines.push({ type: "remove", text: a[start + i++] });
    } else {
      lines.push({ type: "add", text: b[start + j++] });
    }
  }
  for (const text of a.slice(endA)) lines.push({ type: "same", text });

  const keep = lines.map((_, index) =>
    lines
      .slice(Math.max(0, index - context), index + context + 1)
      .some((line) => line.type !== "same"),
  );
  return lines.reduce<DiffLine[]>((out, line, index) => {
    if (keep[index]) out.push(line);
    else if (out[out.length - 1]?.type !== "gap") {
      out.push({ type: "gap", text: "" });
    }
    return out;
  }, []);
}
