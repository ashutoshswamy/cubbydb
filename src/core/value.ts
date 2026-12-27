import { isDate } from "node:util/types";
import { CubbyError } from "./errors.js";

/** SQLite's JSON functions refuse anything nested deeper than this. */
const MAX_DEPTH = 1000;

/** Throws on anything JSON.stringify would silently drop or change. */
function check(value: unknown, where: string, ancestors: Set<object>): void {
  const fail = (what: string): never => {
    throw new CubbyError("INVALID_VALUE", `Cannot save "${where}": ${what}`);
  };

  switch (typeof value) {
    case "string":
    case "boolean":
      return;
    case "number":
      if (!Number.isFinite(value)) fail(`${value} is not valid JSON. Use null or a real number.`);
      return;
    case "undefined":
      return fail("undefined is not valid JSON. Use null, or leave the field out.");
    case "bigint":
      return fail("BigInt is not valid JSON. Convert it to a string first.");
    case "function":
    case "symbol":
      return fail(`a ${typeof value} is not valid JSON. Remove it.`);
  }
  if (value === null) return;
  if (isDate(value)) {
    if (Number.isNaN(value.getTime())) fail("the Date is invalid.");
    return;
  }

  const object = value as object;
  if (ancestors.has(object)) fail("the object contains itself. Remove the circular reference.");
  if (ancestors.size >= MAX_DEPTH) fail(`it is nested more than ${MAX_DEPTH} levels deep.`);
  ancestors.add(object);
  if (Array.isArray(object)) {
    // Not forEach: that skips holes, which JSON would turn into null.
    for (let i = 0; i < object.length; i++) check(object[i], `${where}.${i}`, ancestors);
  } else {
    // A plain object's prototype is null or an Object.prototype (from any realm).
    const proto = Object.getPrototypeOf(object);
    if (proto !== null && Object.getPrototypeOf(proto) !== null) {
      fail(`a ${object.constructor?.name ?? "class instance"} would lose its type. Convert it to a plain object or list.`);
    }
    if (Object.getOwnPropertySymbols(object).length > 0) fail("symbol keys are not valid JSON. Remove them.");
    for (const [name, item] of Object.entries(object)) check(item, `${where}.${name}`, ancestors);
  }
  ancestors.delete(object);
}

export function encode(value: unknown, where: string, maxBytes: number): string {
  check(value, where, new Set());
  const text = JSON.stringify(value);
  const bytes = Buffer.byteLength(text);
  if (bytes > maxBytes) {
    throw new CubbyError(
      "VALUE_TOO_LARGE",
      `Cannot save "${where}": it is ${bytes} bytes and the limit is ${maxBytes}. Split it over several keys, or raise maxValueBytes.`,
    );
  }
  return text;
}
