/** Splits a stored object into its top-level fields. `cut` means the preview ended before the object did. */
export function readFields(preview: string): { fields: Map<string, unknown>; cut: boolean } | null {
  if (!preview.startsWith("{")) return null;
  try {
    return { fields: new Map(Object.entries(JSON.parse(preview))), cut: false };
  } catch {
    // Cut off: keep the fields that are complete.
    let depth = 0;
    let end = 0;
    for (const { 0: token, index } of preview.matchAll(/"(?:[^"\\]|\\(?:.|$))*(?:"|$)|[{}[\],]/gs)) {
      if (token === "{" || token === "[") depth++;
      else if (token === "}" || token === "]") depth--;
      else if (token === "," && depth === 1) end = index;
    }
    return { fields: new Map(end ? Object.entries(JSON.parse(`${preview.slice(0, end)}}`)) : []), cut: true };
  }
}

/** The fields worth a column: the most common ones, in the order they appear. */
export function pickColumns(objects: Map<string, unknown>[], max: number): string[] {
  const counts = new Map<string, number>();
  for (const fields of objects) for (const name of fields.keys()) counts.set(name, (counts.get(name) ?? 0) + 1);
  // A column that is mostly blank tells less than the JSON does.
  const common = [...counts].filter(([, count]) => count >= objects.length * 0.3);
  const kept = new Set([...common].sort((a, b) => b[1] - a[1]).slice(0, max).map(([name]) => name));
  return common.map(([name]) => name).filter((name) => kept.has(name));
}

/** A field's value as a cell shows it. Text keeps its quotes, so "100" and 100 look different. */
export function describe(value: unknown): { text: string; kind: "string" | "literal" | "nested" } {
  if (typeof value === "string") return { text: JSON.stringify(value), kind: "string" };
  if (typeof value !== "object" || value === null) return { text: String(value), kind: "literal" };
  const size = Object.keys(value).length;
  const unit = Array.isArray(value) ? "item" : "field";
  return { text: `${size} ${unit}${size === 1 ? "" : "s"}`, kind: "nested" };
}

/** The fields that differ between two versions of an entry, by name. */
export function changedFields(now: Map<string, unknown>, before: Map<string, unknown>): string[] {
  return [...now].filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(before.get(name))).map(([name]) => name);
}

/** For each line, whether the other text lacks it. A line that only moved, or only gained a comma, does not count. */
export function newLines(text: string, other: string): boolean[] {
  const bare = (line: string) => line.replace(/,?\s*$/, "");
  const known = new Set(other.split("\n").map(bare));
  return text.split("\n").map((line) => !known.has(bare(line)));
}
