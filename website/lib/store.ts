/** The one entry in the console on the home page. It follows the rules of src/core/engine.ts. */
export interface Value {
  balance?: number;
  items?: string[];
}
export interface Store {
  value?: Value;
  /** Earlier values, newest first. `id` tells equal ones apart. */
  past: { id: number; value: Value }[];
  last: { call: string; returns: string; changed?: keyof Value | "ann"; count: number };
}
export type Call = "add" | "push" | "delete" | "undo";

const ITEMS = ["shield", "map", "rope"];
const KEPT = 10;

export const START: Store = {
  value: { balance: 500, items: ["sword"] },
  past: [],
  last: { call: `db.get("ann.balance")`, returns: "500", count: 0 },
};

/** Written the way JavaScript would be, not JSON. */
export const print = ({ balance, items }: Value) =>
  `{ ${[balance !== undefined && `balance: ${balance}`, items && `items: [${items.map((item) => `"${item}"`).join(", ")}]`].filter(Boolean).join(", ")} }`;

export const nextItem = ({ value }: Store) => ITEMS.find((item) => !value?.items?.includes(item));

export function run(store: Store, call: Call): Store {
  const { value, past } = store;
  const count = store.last.count + 1;
  // What a write replaces goes into history.
  const kept = value ? [{ id: count, value }, ...past].slice(0, KEPT) : past;
  if (call === "add") {
    const balance = (value?.balance ?? 0) + 100;
    return { value: { ...value, balance }, past: kept, last: { call: `db.add("ann.balance", 100)`, returns: String(balance), changed: "balance", count } };
  }
  if (call === "push") {
    const item = nextItem(store);
    if (!item) return store;
    const items = [...(value?.items ?? []), item];
    return { value: { ...value, items }, past: kept, last: { call: `db.push("ann.items", "${item}")`, returns: `[${items.map((item) => `"${item}"`).join(", ")}]`, changed: "items", count } };
  }
  if (call === "delete") return { value: undefined, past: kept, last: { call: `db.delete("ann")`, returns: String(!!value), count } };
  const [back] = past;
  if (!back) return { ...store, last: { call: `db.undo("ann")`, returns: "false", count } };
  return { value: back.value, past: kept, last: { call: `db.undo("ann")`, returns: "true", changed: "ann", count } };
}
