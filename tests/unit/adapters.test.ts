import session from "express-session";
import Keyv from "keyv";
import { beforeEach, expect, test, vi } from "vitest";
import { CubbyDB, keyvStore, sessionStore } from "../../src/core/index.js";

let db: CubbyDB;
beforeEach(() => {
  db = new CubbyDB({ path: ":memory:" });
  return () => db.close();
});

test("Keyv", async () => {
  const store = () => keyvStore(db.table("cache"));
  const a = new Keyv({ store: store(), namespace: "a" });
  const b = new Keyv({ store: store(), namespace: "b" });
  await a.set("x.y", { n: 1 });
  await a.set("x.y", { n: 2 });
  await a.set("short", 1, 30);
  await b.set("x.y", "other");
  expect(await a.get("x.y")).toEqual({ n: 2 });
  expect(await a.has("x.y")).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(await a.get("short")).toBeUndefined();
  expect(await a.delete("missing")).toBe(false);
  await a.clear();
  expect(await a.get("x.y")).toBeUndefined();
  expect(await b.get("x.y")).toBe("other");
  expect(await b.delete("x.y")).toBe(true);
  expect(await db.table("cache").count()).toBe(0);
  for (const { key } of (await db.table("cache").list()).entries) expect(await db.table("cache").history(key)).toEqual([]);
});

test("Keyv 5 clears only its namespace", async () => {
  const store: ReturnType<typeof keyvStore> & { namespace?: string } = keyvStore(db.table("cache"));
  await store.set("a:x", "1");
  await store.set("b:x", "2");
  store.namespace = "a";
  await store.clear();
  expect(await store.get("a:x")).toBeUndefined();
  expect(await store.get("b:x")).toBe("2");
});

test("express-session", async () => {
  const sessions = db.table("sessions");
  const store = sessionStore(session, sessions);
  expect(store).toBeInstanceOf(session.Store);
  const call = <T>(run: (done: (error: unknown, result?: T) => void) => void) =>
    new Promise<T | undefined>((resolve, reject) => run((error, result) => (error ? reject(error) : resolve(result))));
  const data = (ms: number) => ({ cookie: { originalMaxAge: ms, expires: new Date(Date.now() + ms) }, user: "ann" }) as unknown as session.SessionData;
  await call((done) => store.set("a.b", data(60_000), done));
  expect(await call((done) => store.get("a.b", done))).toMatchObject({ user: "ann" });
  await call((done) => store.touch!("a.b", data(120_000), done as () => void));
  expect(await sessions.ttl("a.b")).toBeGreaterThan(60_000);
  await call((done) => store.set("a.b", data(60_000), done));
  await call((done) => store.destroy("a.b", done));
  expect(await call((done) => store.get("a.b", done))).toBeUndefined();
  expect(await sessions.history("a.b")).toEqual([]);
  await call((done) => store.set("late", data(-1), done));
  expect(await sessions.count()).toBe(0);
  await db.close();
  await expect(call((done) => store.get("x", done))).rejects.toMatchObject({ code: "CLOSED" });
  db = new CubbyDB({ path: ":memory:" });
});

test("a listener's error is reported and does not stop the others", async () => {
  const failed = vi.fn();
  const before = process.listeners("uncaughtException");
  process.removeAllListeners("uncaughtException");
  process.on("uncaughtException", failed);
  try {
    const seen: unknown[] = [];
    await db.watch("k", () => {
      throw new Error("mine");
    });
    await db.watch("k", (value) => seen.push(value));
    await db.set("k", 1);
    await expect.poll(() => seen).toEqual([1]);
    expect(failed).toHaveBeenCalledOnce();
  } finally {
    process.removeAllListeners("uncaughtException");
    for (const listener of before) process.on("uncaughtException", listener);
  }
});

test("inside a transaction", async () => {
  await db.set("ann", { n: 5 });
  await db.transaction((tx) => {
    expect(tx.sub("ann.n", 2)).toBe(3);
    expect(tx.update<number>("ann.n", (n = 0) => n + 1)).toBe(4);
    expect(tx.count()).toBe(1);
    expect(tx.table("t").clear()).toBe(0);
    expect(tx.delete("ann", { history: false })).toBe(true);
  });
  expect(await db.count()).toBe(0);
});
