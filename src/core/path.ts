import { CubbyError } from "./errors.js";

/** `"user.balance"`, or an array when a key contains dots: `["example.com", "visits"]`. */
export type Path = string | readonly (string | number)[];

export interface ParsedPath {
  key: string;
  rest: string[];
  /** For error messages. */
  text: string;
}

const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);
const INDEX = /^(0|[1-9]\d*)$/;

/** Checks a table name or a whole key. */
export function checkName(name: unknown, what: "Key" | "Table name"): asserts name is string {
  let problem: string | undefined;
  if (typeof name !== "string") problem = `must be a string, not ${typeof name}`;
  else if (name === "") problem = "must not be empty";
  // Browsers collapse these inside a URL even when encoded, so Studio could never reach them.
  else if (name === "." || name === "..") problem = `must not be "${name}"`;
  // SQLite would cut the text at a NUL and replace broken surrogates, merging distinct keys.
  else if (name.includes("\0") || !name.isWellFormed()) problem = "must be valid text without NUL characters";
  if (problem) throw new CubbyError("INVALID_PATH", `${what} ${problem}.`);
}

export function parsePath(path: Path): ParsedPath {
  let parts: string[];
  if (typeof path === "string") {
    parts = path.split(".");
    if (parts.includes("")) {
      throw new CubbyError(
        "INVALID_PATH",
        `Path "${path}" has an empty part. For a key that contains dots, use an array: ["example.com", "visits"].`,
      );
    }
  } else if (Array.isArray(path) && path.length > 0) {
    parts = path.map((part) => {
      if (typeof part === "string") return part;
      if (Number.isSafeInteger(part) && part >= 0) return String(part);
      throw new CubbyError("INVALID_PATH", "Path arrays may only hold strings and whole numbers from 0 up.");
    });
  } else {
    throw new CubbyError("INVALID_PATH", "A path must be a string or a non-empty array.");
  }

  const text = typeof path === "string" ? path : JSON.stringify(parts);
  const forbidden = parts.find((part) => FORBIDDEN.has(part));
  if (forbidden) {
    throw new CubbyError("INVALID_PATH", `Path "${text}" uses the reserved name "${forbidden}". Choose another name.`);
  }
  const [key, ...rest] = parts;
  checkName(key, "Key");
  return { key, rest, text };
}

/** Splits a field path inside a value, such as `"items.0"`. */
export function fieldParts(field: string): string[] {
  const { key, rest } = parsePath(field);
  return [key, ...rest];
}

/** Returns `undefined` when missing; stored JSON never contains `undefined` itself. */
function child(parent: unknown, part: string): unknown {
  if (Array.isArray(parent)) return INDEX.test(part) ? parent[Number(part)] : undefined;
  if (typeof parent === "object" && parent !== null && Object.hasOwn(parent, part)) {
    return (parent as Record<string, unknown>)[part];
  }
  return undefined;
}

export function readAt(root: unknown, rest: string[]): unknown {
  return rest.reduce(child, root);
}

/** Puts `value` at the path, creating missing parent objects. Returns the new root. */
export function writeAt(root: unknown, { rest, text }: ParsedPath, value: unknown): unknown {
  if (rest.length === 0) return value;
  const top = root === undefined ? {} : root;
  let node: unknown = top;
  rest.forEach((part, i) => {
    if (typeof node !== "object" || node === null) {
      const kind = node === null ? "null" : `a ${typeof node}`;
      throw new CubbyError(
        "TYPE_MISMATCH",
        `Cannot write "${text}": the value before "${part}" is ${kind}, not an object or list. Replace that value first.`,
      );
    }
    if (Array.isArray(node) && !(INDEX.test(part) && Number(part) <= node.length)) {
      throw new CubbyError(
        "TYPE_MISMATCH",
        `Cannot write "${text}": "${part}" is not a position in a list of ${node.length}. Use 0 to ${node.length}, or push().`,
      );
    }
    let next = i === rest.length - 1 ? value : child(node, part);
    if (next === undefined) next = {};
    (node as Record<string, unknown>)[part] = next;
    node = next;
  });
  return top;
}

/** Removes one field in place. Returns whether it existed. */
export function removeAt(root: unknown, rest: string[]): boolean {
  const parent = readAt(root, rest.slice(0, -1));
  const last = rest.at(-1)!;
  if (child(parent, last) === undefined) return false;
  if (Array.isArray(parent)) parent.splice(Number(last), 1);
  else delete (parent as Record<string, unknown>)[last];
  return true;
}
