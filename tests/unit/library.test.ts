import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, onTestFinished, test } from "vitest";
import { CubbyDB } from "../../src/core/index.js";
import { tempFile } from "../tmp.js";

let db: CubbyDB;
beforeEach(() => {
  db = new CubbyDB({ path: ":memory:" });
  return () => db.close();
});

const code = (value: string) => expect.objectContaining({ name: "CubbyError", code: value });

test("the README example", async () => {
  await db.set("user_123", { balance: 500, items: ["sword"] });
  expect(await db.add("user_123.balance", 100)).toBe(600);
  expect(await db.push("user_123.items", "shield")).toEqual(["sword", "shield"]);
  expect(await db.get("user_123")).toEqual({ balance: 600, items: ["sword", "shield"] });
  await db.table("guilds").set("42", { prefix: "!" });
  expect(await db.get("42")).toBeUndefined();
  expect(await db.table("guilds").get("42.prefix")).toBe("!");
});

describe("reading and deleting", () => {
  test("missing, null and inherited names", async () => {
    await db.set("a", { n: null, list: [1] });
    expect(await db.has("a.n")).toBe(true);
    expect(await db.get("a.n")).toBeNull();
    for (const path of ["b", "a.x", "a.n.x", "a.toString", "a.list.length", "a.list.1", "a.list.01"]) {
      expect(await db.has(path), path).toBe(false);
    }
  });

  test("delete reports whether it existed, and closes gaps in lists", async () => {
    await db.set("a", { x: 1, list: ["p", "q", "r"] });
    expect(await db.delete("a.x")).toBe(true);
    expect(await db.delete("a.x")).toBe(false);
    expect(await db.delete("a.list.1")).toBe(true);
    expect(await db.get("a")).toEqual({ list: ["p", "r"] });
    expect(await db.delete("a")).toBe(true);
    expect(await db.delete("a")).toBe(false);
  });
});

describe("writing", () => {
  test("creates parents and sets list positions", async () => {
    await db.set("a.b.0", 1);
    expect(await db.get("a")).toEqual({ b: { 0: 1 } });
    await db.set("l", [1, 2]);
    await db.set("l.0", 9);
    await db.set("l.2", 3);
    expect(await db.get("l")).toEqual([9, 2, 3]);
    await expect(db.set("l.5", 1)).rejects.toEqual(code("TYPE_MISMATCH"));
    await expect(db.set("l.x", 1)).rejects.toEqual(code("TYPE_MISMATCH"));
  });

  test("refuses to write through a non-object", async () => {
    for (const value of [5, null, "text"]) {
      await db.set("a", value);
      await expect(db.set("a.b", 1)).rejects.toEqual(code("TYPE_MISMATCH"));
      expect(await db.get("a")).toBe(value);
    }
  });

  test("add, push and pull start empty and check types", async () => {
    expect(await db.add("n", 2)).toBe(2);
    expect(await db.pull("missing", 1)).toEqual([]);
    expect(await db.has("missing")).toBe(false);
    await db.push("l", { a: 1, b: 2 });
    await db.push("l", { b: 2, a: 1 });
    await db.push("l", "keep");
    expect(await db.pull("l", { a: 1, b: 2 })).toEqual(["keep"]);
    await expect(db.add("l", 1)).rejects.toEqual(code("TYPE_MISMATCH"));
    await expect(db.push("n", 1)).rejects.toEqual(code("TYPE_MISMATCH"));
    await expect(db.pull("n", 1)).rejects.toEqual(code("TYPE_MISMATCH"));
    await expect(db.add("n", "1" as never)).rejects.toEqual(code("INVALID_VALUE"));
    await db.set("max", Number.MAX_VALUE);
    await expect(db.add("max", Number.MAX_VALUE)).rejects.toEqual(code("INVALID_VALUE"));
  });
});

describe("paths", () => {
  test("array paths reach keys with dots", async () => {
    await db.add(["example.com", "visits"], 1);
    expect(await db.get(["example.com"])).toEqual({ visits: 1 });
    expect(await db.get("example.com")).toBeUndefined();
  });

  test.each([
    "", ".", "a..b", "a.", [], ["a", -1], ["a", 1.5], [""], [".."], ["a\0b"], ["\ud800"], undefined, 5,
    "__proto__.x", "a.__proto__.x", "a.constructor.prototype", ["a", "prototype"],
  ])("rejects %j", async (path) => {
    await expect(db.set(path as never, 1)).rejects.toEqual(code("INVALID_PATH"));
    await expect(db.get(path as never)).rejects.toEqual(code("INVALID_PATH"));
    expect(({} as { x?: unknown }).x).toBeUndefined();
  });
});

describe("values", () => {
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  let deep: unknown = 1;
  for (let i = 0; i < 1001; i++) deep = [deep];

  test.each([
    ["undefined", undefined], ["nested undefined", { a: undefined }], ["list hole", [1, , 2]], ["function", () => {}],
    ["BigInt", 1n], ["NaN", NaN], ["Infinity", [Infinity]], ["circular", circular], ["Map", new Map()],
    ["class", new (class Player {})()], ["symbol key", { [Symbol("s")]: 1 }], ["bad date", new Date(NaN)], ["too deep", deep],
  ])("rejects %s", async (_name, value) => {
    await expect(db.set("a", value)).rejects.toEqual(code("INVALID_VALUE"));
    await expect(db.set("p.q", value)).rejects.toEqual(code("INVALID_VALUE"));
    expect((await db.list()).entries).toEqual([]);
  });

  test("dates become ISO strings, and a repeated object is not circular", async () => {
    const shared = { at: new Date(0) };
    await db.set("a", [shared, shared, Object.create(null)]);
    const at = "1970-01-01T00:00:00.000Z";
    expect(await db.get("a")).toEqual([{ at }, { at }, {}]);
    expect(await db.push("dates", new Date(0))).toEqual([at]);
  });

  test("the size limit counts bytes and the whole value", async () => {
    const small = new CubbyDB({ path: ":memory:", maxValueBytes: 10 });
    onTestFinished(() => small.close());
    await small.set("a", "12345678");
    await expect(small.set("a", "123456789")).rejects.toEqual(code("VALUE_TOO_LARGE"));
    await expect(small.set("b", "ééééé")).rejects.toEqual(code("VALUE_TOO_LARGE"));
    await small.set("c", [1, 2, 3]);
    await small.push("c", 4);
    await expect(small.push("c", 5)).rejects.toEqual(code("VALUE_TOO_LARGE"));
    expect(await small.get("c")).toEqual([1, 2, 3, 4]);
  });
});

test("list pages through keys in order", async () => {
  for (const key of ["b", "user_2", "a", "user_1", "user_3", "userX", "é", "😀"]) await db.set(key, key);
  const first = await db.list({ prefix: "user_", limit: 2 });
  expect(first).toEqual({ entries: [{ key: "user_1", value: "user_1" }, { key: "user_2", value: "user_2" }], cursor: "user_2" });
  const second = await db.list({ prefix: "user_", limit: 2, cursor: first.cursor });
  expect(second).toEqual({ entries: [{ key: "user_3", value: "user_3" }], cursor: undefined });
  expect((await db.list()).entries.map((e) => e.key)).toEqual(["a", "b", "userX", "user_1", "user_2", "user_3", "é", "😀"]);
  await expect(db.list({ limit: 0 })).rejects.toEqual(code("INVALID_VALUE"));
});

describe("transactions", () => {
  test("save everything and return the result", async () => {
    const total = await db.transaction((tx) => {
      tx.add("alice", -50);
      tx.table("bank").set("open", true);
      return tx.add("bob", 50);
    });
    expect(total).toBe(50);
    expect(await db.get("alice")).toBe(-50);
    expect(await db.table("bank").get("open")).toBe(true);
  });

  test("a failure changes nothing", async () => {
    await db.set("alice", 100);
    const oops = new Error("oops");
    await expect(db.transaction((tx) => {
      tx.add("alice", -50);
      tx.table("new").set("x", 1);
      throw oops;
    })).rejects.toBe(oops);
    expect(await db.get("alice")).toBe(100);
    expect(await db.table("new").has("x")).toBe(false);
  });

  test("async callbacks, outside calls and late calls are refused", async () => {
    await expect(db.transaction(async (tx) => {
      tx.set("a", 1);
      await null;
      tx.set("b", 1);
    })).rejects.toEqual(code("TYPE_MISMATCH"));
    expect((await db.list()).entries).toEqual([]);

    let outside: Promise<void> | undefined;
    let leaked: { set(path: string, value: unknown): void } | undefined;
    await db.transaction((tx) => {
      outside = db.set("a", 1);
      outside.catch(() => {});
      leaked = tx;
    });
    await expect(outside).rejects.toEqual(code("TYPE_MISMATCH"));
    expect(() => leaked!.set("a", 1)).toThrow(code("CLOSED"));
  });
});

test("renameTable keeps entries and history, and never overwrites", async () => {
  await db.table("a").set("k", 1);
  await db.table("a").set("k", 2);
  await db.set("x", 1);
  await expect(db.renameTable("a", "main")).rejects.toEqual(code("INVALID_PATH"));
  await expect(db.renameTable("a", "")).rejects.toEqual(code("INVALID_PATH"));
  expect(await db.renameTable("missing", "b")).toBe(false);
  expect(await db.renameTable("a", "a")).toBe(true);
  expect(await db.renameTable("a", "b")).toBe(true);
  expect((await db.tables()).map(({ name }) => name)).toEqual(["b", "main"]);
  expect(await db.table("b").undo("k")).toBe(true);
  expect(await db.table("b").get("k")).toBe(1);
});

describe("the file", () => {
  test("is created with its folder, survives reopening, and closes twice", async () => {
    const path = join(dirname(tempFile()), "deep/er/x.sqlite");
    const first = new CubbyDB({ path });
    await first.set("a", 1);
    await first.close();
    await first.close();
    await expect(first.get("a")).rejects.toEqual(code("CLOSED"));
    const second = new CubbyDB({ path });
    expect(await second.get("a")).toBe(1);
    await second.close();
  });

  test("another program's database is left alone", () => {
    const path = tempFile();
    const other = new DatabaseSync(path);
    other.exec("CREATE TABLE theirs (x)");
    expect(() => new CubbyDB({ path })).toThrow(code("DATABASE_ERROR"));
    expect(other.prepare("SELECT count(*) AS n FROM sqlite_master").get()).toEqual({ n: 1 });
    expect(other.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "delete" });
    other.close();
  });

  test("a newer schema and a non-database are refused", async () => {
    const path = tempFile();
    await new CubbyDB({ path }).close();
    const raw = new DatabaseSync(path);
    raw.exec("PRAGMA user_version = 99");
    raw.close();
    expect(() => new CubbyDB({ path })).toThrow(code("NEWER_SCHEMA"));
    const text = tempFile();
    writeFileSync(text, "not a database ".repeat(100));
    expect(() => new CubbyDB({ path: text })).toThrow(code("DATABASE_ERROR"));
  });

  test("a held lock gives DATABASE_BUSY after about 5 seconds", async () => {
    const path = tempFile();
    const file = new CubbyDB({ path });
    const raw = new DatabaseSync(path);
    raw.exec("BEGIN IMMEDIATE");
    const start = Date.now();
    await expect(file.set("a", 1)).rejects.toEqual(code("DATABASE_BUSY"));
    expect(Date.now() - start).toBeGreaterThanOrEqual(4900);
    raw.exec("ROLLBACK");
    await file.set("a", 1);
    raw.close();
    await file.close();
  });

  test("waiting for a lock does not block the program, and calls keep their order", async () => {
    const path = tempFile();
    const file = new CubbyDB({ path });
    await file.set("list", []);
    const raw = new DatabaseSync(path);
    raw.exec("BEGIN IMMEDIATE");
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    const calls = [
      file.push("list", 1),
      file.transaction((tx) => tx.push("list", 2)),
      file.get("list"),
      file.push("list", 3),
      file.backup(`${path}.bak`),
      file.close(),
    ];
    const late = expect(file.get("list")).rejects.toEqual(code("CLOSED"));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(ticks).toBeGreaterThan(10);
    clearInterval(timer);
    raw.exec("ROLLBACK");
    expect((await Promise.all(calls)).slice(0, 4)).toEqual([[1], [1, 2], [1, 2], [1, 2, 3]]);
    await late;
    raw.close();
    const copy = new CubbyDB({ path: `${path}.bak` });
    expect(await copy.get("list")).toEqual([1, 2, 3]);
    await copy.close();
  });
});
