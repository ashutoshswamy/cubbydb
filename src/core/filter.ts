import { isDeepStrictEqual } from "node:util";
import { CubbyError } from "./errors.js";
import { fieldParts, readAt } from "./path.js";

type Primitive = string | number | boolean | null;

export interface Conditions {
  eq?: unknown;
  ne?: unknown;
  gt?: number | string;
  gte?: number | string;
  lt?: number | string;
  lte?: number | string;
  /** The list holds this item, or the text holds this text. */
  contains?: unknown;
}

/** Field paths inside each value, all of which must match: `{ balance: { gte: 100 }, "team.name": "red" }`. */
export type Where = Record<string, Primitive | Conditions>;

const ordered = (test: (a: number | string, b: number | string) => boolean) => (value: unknown, wanted: unknown) =>
  typeof value === typeof wanted && (typeof value === "number" || typeof value === "string") && test(value, wanted as typeof value);

const OPERATORS: Record<keyof Conditions, (value: unknown, wanted: unknown) => boolean> = {
  eq: isDeepStrictEqual,
  ne: (value, wanted) => !isDeepStrictEqual(value, wanted),
  gt: ordered((a, b) => a > b),
  gte: ordered((a, b) => a >= b),
  lt: ordered((a, b) => a < b),
  lte: ordered((a, b) => a <= b),
  contains: (value, wanted) =>
    Array.isArray(value) ? value.some((item) => isDeepStrictEqual(item, wanted))
    : typeof value === "string" && typeof wanted === "string" && value.includes(wanted),
};

/** Every condition of a filter, one by one. */
export function conditionsOf(where: Where): { field: string; name: keyof Conditions; wanted: unknown }[] {
  if (typeof where !== "object" || where === null || Array.isArray(where)) {
    throw new CubbyError("INVALID_VALUE", "where must be an object of fields and conditions.");
  }
  return Object.entries(where).flatMap(([field, condition]) => {
    const conditions = typeof condition === "object" && condition !== null ? condition : { eq: condition };
    return Object.entries(conditions).map(([name, wanted]) => {
      if (!Object.hasOwn(OPERATORS, name)) {
        throw new CubbyError("INVALID_VALUE", `Unknown condition "${name}" for "${field}". Use ${Object.keys(OPERATORS).join(", ")}.`);
      }
      return { field, name: name as keyof Conditions, wanted };
    });
  });
}

export function compileWhere(where: Where): (value: unknown) => boolean {
  const tests = conditionsOf(where).map(({ field, name, wanted }) => {
    const parts = fieldParts(field);
    return (value: unknown) => OPERATORS[name](readAt(value, parts), wanted);
  });
  return (value) => tests.every((test) => test(value));
}
