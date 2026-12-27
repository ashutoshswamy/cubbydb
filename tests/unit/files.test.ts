import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test, vi } from "vitest";
import { CubbyDB, readImport, readQuickDb, RemoteDB, type ReadImportOptions } from "../../src/core/index.js";
import { tempFile } from "../tmp.js";

const code = (value: string) => expect.objectContaining({ name: "CubbyError", code: value });

test("a file from version 0.1 is upgraded and keeps its data", async () => {
  const path = tempFile();
  const raw = new DatabaseSync(path);
  raw.exec(`
    CREATE TABLE cubby_tables (name TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE cubby_entries (
      tbl TEXT NOT NULL REFERENCES cubby_tables(name) ON UPDATE CASCADE ON DELETE CASCADE, key TEXT NOT NULL,
      value TEXT NOT NULL CHECK (json_valid(value)), version INTEGER NOT NULL, created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, PRIMARY KEY (tbl, key)) WITHOUT ROWID;
    CREATE TABLE cubby_counter (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL);
    INSERT INTO cubby_counter VALUES (1, 7);
    INSERT INTO cubby_tables VALUES ('main', 5), ('t', 5);
    INSERT INTO cubby_entries VALUES ('main', 'a', '{"n":1}', 6, 5, 6), ('t', 'b', '2', 7, 5, 6);
    PRAGMA user_version = 1;`);
  raw.close();
  const db = new CubbyDB({ path });
  expect(await db.add("a.n", 1)).toBe(2);
  expect(await db.table("t").get("b")).toBe(2);
  expect(await db.history("a")).toMatchObject([{ version: 6, value: { n: 1 }, savedAt: 6 }]);
  await db.close();
});

test("a file from before history kept expiries is upgraded", async () => {
  const path = tempFile();
  const old = new CubbyDB({ path });
  await old.set("k", 1);
  await old.set("k", 2);
  await old.close();
  const raw = new DatabaseSync(path);
  raw.exec("DROP TABLE cubby_index_rows; DROP TABLE cubby_indexes; ALTER TABLE cubby_history DROP COLUMN expires_at; PRAGMA user_version = 2");
  raw.close();
  const db = new CubbyDB({ path });
  expect(await db.undo("k")).toBe(true);
  expect(await db.get("k")).toBe(1);
  await db.close();
});

test("a file from before indexes is upgraded", async () => {
  const path = tempFile();
  const old = new CubbyDB({ path });
  await old.set("k", { n: 1 });
  await old.close();
  const raw = new DatabaseSync(path);
  raw.exec("DROP TABLE cubby_index_rows; DROP TABLE cubby_indexes; PRAGMA user_version = 3");
  raw.close();
  const db = new CubbyDB({ path });
  await db.index("n");
  expect(await db.count({ where: { n: 1 } })).toBe(1);
  await db.close();
});

test("the history size is kept in the file", async () => {
  const path = tempFile();
  const app = new CubbyDB({ path, history: 2 });
  const studio = new CubbyDB({ path });
  for (let i = 0; i < 5; i++) await studio.set("k", i);
  expect((await app.history("k")).map(({ value }) => value)).toEqual([3, 2]);
  await studio.close();
  await app.close();
  const off = new CubbyDB({ path, history: 0 });
  await off.set("z", 1);
  await off.set("z", 2);
  expect(await off.history("z")).toEqual([]);
  await off.close();
});

describe("encryption", () => {
  test("no value is readable in the file, its log or a backup, and values cannot be swapped", async () => {
    const path = tempFile();
    const encryptionKey = "correct horse battery";
    const db = new CubbyDB({ path, encryptionKey });
    await db.set("a", "TOPSECRET1");
    await db.set("a", "TOPSECRET2");
    await db.set("b", "TOPSECRET3");
    await db.backup(`${path}.bak`);
    for (const file of [path, `${path}-wal`, `${path}.bak`]) expect(readFileSync(file).includes("TOPSECRET"), file).toBe(false);
    await db.close();
    const raw = new DatabaseSync(path);
    raw.exec("UPDATE cubby_entries SET value = (SELECT value FROM cubby_entries WHERE key = 'b') WHERE key = 'a'");
    raw.close();
    const again = new CubbyDB({ path, encryptionKey });
    await expect(again.get("a")).rejects.toEqual(code("WRONG_KEY"));
    expect(await again.get("b")).toBe("TOPSECRET3");
    await again.close();
    expect(() => new CubbyDB({ path: tempFile(), encryptionKey: "short" })).toThrow(code("INVALID_VALUE"));
  });
});

test("backup copies everything and never overwrites", async () => {
  const path = tempFile();
  const db = new CubbyDB({ path });
  await db.set("a", 1);
  await db.backup(`${path}.bak`);
  await db.set("a", 2);
  await expect(db.backup(`${path}.bak`)).rejects.toEqual(code("DATABASE_ERROR"));
  const copy = new CubbyDB({ path: `${path}.bak` });
  expect(await copy.get("a")).toBe(1);
  await copy.close();
  await db.close();
});

test("a quick.db file is imported without being changed", async () => {
  const path = tempFile();
  const raw = new DatabaseSync(path);
  // The tables quick.db 9 creates, and the text it saves in them.
  raw.exec(`
    CREATE TABLE json (ID TEXT PRIMARY KEY, json TEXT);
    CREATE TABLE guilds (ID TEXT PRIMARY KEY, json TEXT);
    CREATE TABLE unrelated (x);
    INSERT INTO json VALUES ('user_1', '{"balance":5,"items":["a"]}'), ('text', '"hi"'), ('off', 'false');
    INSERT INTO guilds VALUES ('42', '{"prefix":"!"}');`);
  raw.close();
  const before = readFileSync(path);
  const db = new CubbyDB({ path: ":memory:" });
  expect(await db.import(readQuickDb(path))).toMatchObject({ added: 4 });
  expect(await db.get("user_1.items.0")).toBe("a");
  expect(await db.get("off")).toBe(false);
  expect(await db.table("guilds").get("42.prefix")).toBe("!");
  await db.close();
  expect(readFileSync(path).equals(before)).toBe(true);

  const other = tempFile();
  await new CubbyDB({ path: other }).close();
  expect(() => readQuickDb(other)).toThrow(code("DATABASE_ERROR"));
});

test("Enmap and Keyv files are imported", async () => {
  const at = Date.now() + 60_000;
  const read = (sql: string) => {
    const path = tempFile();
    const raw = new DatabaseSync(path);
    raw.exec(sql);
    raw.close();
    return readImport(path).tables;
  };
  // As Enmap 6 writes it.
  expect(read(`
    CREATE TABLE points (key text PRIMARY KEY, value text);
    CREATE TABLE 'internal::autonum' (enmap TEXT PRIMARY KEY, lastnum INTEGER);
    INSERT INTO points VALUES ('ann', '{"t":0,"v":{"a":{"t":2,"v":1},"d":{"t":6,"v":"1970-01-01T00:00:00.000Z"},"n":{"t":5},"u":{"t":7},"l":{"t":4,"v":[{"t":1,"v":"x"}]},"s":{"t":11,"v":[{"t":2,"v":1}]}}}'), ('n', '{"t":2,"v":5}');`,
  )).toEqual([{ name: "points", entries: [{ key: "ann", value: { a: 1, d: "1970-01-01T00:00:00.000Z", n: null, l: ["x"], s: [1] } }, { key: "n", value: 5 }] }]);
  // Older versions store plain JSON.
  expect(read(`CREATE TABLE points (key text PRIMARY KEY, value text); INSERT INTO points VALUES ('ann', '{"t":1}'), ('n', '5');`))
    .toEqual([{ name: "points", entries: [{ key: "ann", value: { t: 1 } }, { key: "n", value: 5 }] }]);
  expect(read(`
    CREATE TABLE "keyv" (key VARCHAR(255) NOT NULL, value TEXT, namespace VARCHAR(255) NOT NULL DEFAULT '', expires BIGINT DEFAULT NULL, UNIQUE(key, namespace));
    INSERT INTO keyv VALUES ('a:b', '{"value":{"x":1},"expires":${at}}', 'ns', ${at}), ('plain', '{"value":[1]}', '', NULL);`,
  )).toEqual([{ name: "ns", entries: [{ key: "a:b", value: { x: 1 }, expiresAt: at }] }, { name: "main", entries: [{ key: "plain", value: [1] }] }]);
  expect(read(`CREATE TABLE keyv (key VARCHAR(255) PRIMARY KEY, value TEXT); INSERT INTO keyv VALUES ('ns:a', '{"value":1,"expires":null}');`))
    .toEqual([{ name: "ns", entries: [{ key: "a", value: 1 }] }]);
  expect(() => read("CREATE TABLE other (x)")).toThrow(code("DATABASE_ERROR"));
});

test("JSON and CSV files are imported", async () => {
  const read = (name: string, text: string, options?: ReadImportOptions) => {
    const path = `${tempFile()}.${name}`;
    writeFileSync(path, text);
    return readImport(path, options).tables;
  };
  // lowdb: every name becomes a key, so paths stay the same.
  expect(read("json", '{"users":[{"id":1}],"n":2}')).toEqual([{ name: "main", entries: [{ key: "users", value: [{ id: 1 }] }, { key: "n", value: 2 }] }]);
  expect(read("json", '[{"slug":"a"}]', { table: "posts", key: "slug" })).toEqual([{ name: "posts", entries: [{ key: "a", value: { slug: "a" } }] }]);
  for (const text of ['[{"a":1}]', "[1]", '[{"id":1},{"id":"1"}]', '{"id":123456789012345678}', "5", "{"]) expect(() => read("json", text), text).toThrow(code("INVALID_VALUE"));

  const csv = '\uFEFFid,name,coins,on,zip\r\n123456789012345678,"Ann ""A"", Jr",5,true,007\r\n\r\n2,"two\nlines",-1.5,false,\r\n';
  expect(read("csv", csv)).toEqual([{
    name: "main",
    entries: [
      { key: "123456789012345678", value: { id: "123456789012345678", name: 'Ann "A", Jr', coins: 5, on: true, zip: "007" } },
      { key: "2", value: { id: "2", name: "two\nlines", coins: -1.5, on: false } },
    ],
  }]);
  expect(read("csv", "id,a\n1,")).toEqual([{ name: "main", entries: [{ key: "1", value: { id: 1 } }] }]);
  for (const text of ['id,a\n1,"x', "id,a\n1", "id,id\n1,2", "a\n1", 'id\n1"2']) expect(() => read("csv", text), text).toThrow(code("INVALID_VALUE"));
});

test("a remote database reports a bad address and an unreachable server", async () => {
  expect(() => new RemoteDB({ url: "http://example.com" })).toThrow(code("INVALID_PATH"));
  for (const url of ["postgres://u:hunter2@127.0.0.1:1/x", "mysql://u:hunter2@127.0.0.1:1/x"]) {
    const db = new RemoteDB({ url });
    const error = await db.get("a").catch((reason: Error) => reason);
    expect(error).toEqual(code("DATABASE_ERROR"));
    expect(String(error)).not.toContain("hunter2");
    await db.close();
  }
});

test("a missing driver is reported, and closing still works", async () => {
  const missing = () => {
    throw new Error("Cannot find package");
  };
  vi.doMock("pg", missing);
  vi.doMock("mysql2/promise", missing);
  try {
    for (const [url, name] of [["postgres://127.0.0.1:1/x", "pg"], ["mysql://127.0.0.1:1/x", "mysql2"]] as const) {
      const db = new RemoteDB({ url });
      await expect(db.get("a")).rejects.toThrow(`npm i ${name}`);
      await db.close();
    }
  } finally {
    vi.doUnmock("pg");
    vi.doUnmock("mysql2/promise");
  }
});
