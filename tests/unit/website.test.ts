import { expect, test } from "vitest";
import { CubbyDB } from "../../src/core/index.js";
import { run, START, type Call } from "../../website/lib/store.js";
import { search } from "../../website/lib/search.js";
import { tempFile } from "../tmp.js";

test("the console on the website behaves like the library", async () => {
  const db = new CubbyDB({ path: tempFile() });
  await db.set("ann", START.value);
  let store = START;
  const calls: Call[] = ["add", "push", "delete", "undo", "undo", "delete", "add", "push", "undo", "push", "delete", "undo", "add", "add"];
  for (const call of calls) {
    store = run(store, call);
    const returned = await { add: () => db.add("ann.balance", 100), push: () => db.push("ann.items", store.value!.items!.at(-1)!), delete: () => db.delete("ann"), undo: () => db.undo("ann") }[call]();
    expect(JSON.stringify(returned).replaceAll(",", ", ")).toBe(store.last.returns);
    expect(await db.get("ann")).toEqual(store.value);
    expect((await db.history("ann")).map(({ value }) => value)).toEqual(store.past.map(({ value }) => value));
  }
  await db.close();
});

test("documentation search puts names before text, and needs every word", () => {
  const items = [
    { title: "Sync", page: "Guide", url: "/a", text: "undo on both sides" },
    { title: "undo(key)", page: "Reference", url: "/b", text: "Brings an earlier value back" },
  ];
  expect(search(items, "undo").map(({ url }) => url)).toEqual(["/b", "/a"]);
  expect(search(items, "Reference earlier").map(({ url }) => url)).toEqual(["/b"]);
  expect(search(items, "undo missing")).toEqual([]);
  expect(search(items, " ")).toEqual([]);
});
