// Also bundled into Studio, so this file must not use Node APIs.

/** Parses JSON and reports an integer JavaScript would round, such as a Discord ID without quotes. */
export function parseExact(json: string): { value: unknown; rounded?: string } {
  let rounded: string | undefined;
  // TypeScript does not know the third argument yet; Node and browsers do.
  const reviver = (_key: string, item: unknown, context?: { source?: string }) => {
    const source = context?.source;
    if (typeof item === "number" && source && /^-?\d+$/.test(source) && String(item) !== source) {
      if (!Number.isFinite(item) || BigInt(source) !== BigInt(item)) rounded ??= source;
    }
    return item;
  };
  const value: unknown = JSON.parse(json, reviver as Parameters<typeof JSON.parse>[1]);
  return rounded ? { value, rounded } : { value };
}

export const roundedMessage = (source: string) => `${source} is too large to store exactly. Put it in quotes.`;
