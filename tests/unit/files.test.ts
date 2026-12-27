import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test, vi } from "vitest";
import { CubbyDB, readQuickDb, RemoteDB } from "../../src/core/index.js";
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
  raw.exec("ALTER TABLE cubby_history DROP COLUMN expires_at; PRAGMA user_version = 2");
  raw.close();
  const db = new CubbyDB({ path });
  expect(await db.undo("k")).toBe(true);
  expect(await db.get("k")).toBe(1);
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
