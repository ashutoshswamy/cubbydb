// The same behaviour on every database. Postgres and MySQL run when
// TEST_POSTGRES_URL and TEST_MYSQL_URL name empty databases; their tables are dropped.
import { createPool } from "mysql2/promise";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CubbyDB, Database, RemoteDB, type SharedOptions } from "../../src/core/index.js";
import { startStudio } from "../../src/server/index.js";
import { tempFile } from "../tmp.js";

const code = (value: string) => expect.objectContaining({ name: "CubbyError", code: value });
const TABLES = ["index_rows", "indexes", "entries", "history", "deletions", "counter", "meta", "users", "tables"].map((name) => `cubby_${name}`);

async function wipe(url: string): Promise<void> {
  if (url.startsWith("mysql")) {
    const pool = createPool(url);
    for (const table of TABLES) await pool.query(`DROP TABLE IF EXISTS ${table}`);
    await pool.end();
  } else {
    const client = new pg.Client(url);
    await client.connect();
    await client.query(`DROP TABLE IF EXISTS ${TABLES.join(", ")}`);
    await client.end();
  }
}

const KEY = "correct horse battery";
const remotes = [["Postgres", process.env.TEST_POSTGRES_URL], ["MySQL", process.env.TEST_MYSQL_URL]].filter(([, url]) => url) as [string, string][];
const targets: [string, string | undefined, SharedOptions][] = [
  ["a file", undefined, {}],
  ["an encrypted file", undefined, { encryptionKey: KEY }],
  ...remotes.map(([name, url]): [string, string, SharedOptions] => [name, url, {}]),
  ...remotes.map(([name, url]): [string, string, SharedOptions] => [`encrypted ${name}`, url, { encryptionKey: KEY }]),
];

describe.each(targets)("on %s", (_name, url, options) => {
  let db: CubbyDB | RemoteDB;
  beforeEach(async () => {
    if (url) await wipe(url);
    db = url ? new RemoteDB({ url, ...options }) : new CubbyDB({ path: tempFile(), ...options });
  });
  afterEach(() => db.close());
  const engine = () => Database.backendOf(db).engine;
  const write: ReturnType<typeof Database.backendOf>["write"] = (step) => Database.backendOf(db).write(step);
  const read: typeof write = (step) => Database.backendOf(db).read(step);

  test("reads and writes", async () => {
    await db.set("user_123", { balance: 500, items: ["sword"], "é😀": null });
    expect(await db.add("user_123.balance", 0.5)).toBe(500.5);
    expect(await db.push("user_123.items", "shield")).toEqual(["sword", "shield"]);
    expect(await db.pull("user_123.items", "sword")).toEqual(["shield"]);
    expect(await db.get("user_123")).toEqual({ balance: 500.5, items: ["shield"], "é😀": null });
    expect(await db.delete("user_123.balance")).toBe(true);
    expect(await db.has("user_123.balance")).toBe(false);
    await db.set("text", "quotes ' \" \\ ? $1 % and\nlines");
    expect(await db.get("text")).toBe("quotes ' \" \\ ? $1 % and\nlines");
    await db.table("guilds").set("42", { prefix: "!" });
    expect(await db.has("42")).toBe(false);
    expect(await db.delete("text")).toBe(true);
    expect(await db.delete("text")).toBe(false);
    await expect(db.add("user_123", 1)).rejects.toEqual(code("TYPE_MISMATCH"));
    await expect(db.set("a..b", 1)).rejects.toEqual(code("INVALID_PATH"));
  });

  test("keeps every key distinct and in byte order", async () => {
    const keys = ["A", "a", "a ", "á", "b", "user_1", "user_2", "userX", "é", "\u{ffff}", "😀"];
    for (const key of [...keys].reverse()) await db.set(key, key);
    const { entries } = await db.list();
    expect(entries.map(({ key }) => key)).toEqual([...keys].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
    expect(entries.every(({ key, value }) => key === value)).toBe(true);
    const first = await db.list({ prefix: "user_", limit: 1 });
    expect(first).toEqual({ entries: [{ key: "user_1", value: "user_1" }], cursor: "user_1" });
    expect((await db.list({ prefix: "user_", limit: 1, cursor: first.cursor! })).entries[0]!.key).toBe("user_2");
  });

  test("sub, update, count, clear and tables", async () => {
    await db.set("ann", { balance: 500 });
    expect(await db.sub("ann.balance", 50)).toBe(450);
    expect(await db.sub("bo", 5)).toBe(-5);
    await expect(db.sub("ann", 1)).rejects.toEqual(code("TYPE_MISMATCH"));
    await expect(db.sub("bo", "1" as never)).rejects.toEqual(code("INVALID_VALUE"));
    expect(await db.update<number>("ann.balance", (n = 0) => n * 2)).toBe(900);
    expect(await db.update<number>("new", (n = 7) => n)).toBe(7);
    await expect(db.update("ann", () => { throw new Error("mine"); })).rejects.toThrow("mine");
    await expect(db.update("ann", () => undefined)).rejects.toEqual(code("INVALID_VALUE"));
    expect(await db.get("ann")).toEqual({ balance: 900 });
    expect(await db.count()).toBe(3);
    expect(await db.count({ prefix: "a" })).toBe(1);
    expect(await db.count({ where: { balance: { gt: 1 } } })).toBe(1);
    const logs = db.table("logs");
    for (let i = 0; i < 3; i++) await logs.set(`k${i}`, i);
    expect(await db.tables()).toEqual([{ name: "logs", count: 3 }, { name: "main", count: 3 }]);
    expect(await logs.clear()).toBe(3);
    expect(await logs.count()).toBe(0);
    expect(await logs.undo("k1")).toBe(true);
    expect(await logs.get("k1")).toBe(1);
    expect(await db.dropTable("logs")).toBe(true);
    expect(await db.dropTable("logs")).toBe(false);
    expect((await db.tables()).map(({ name }) => name)).toEqual(["main"]);
    expect(await db.count()).toBe(3);
  });

  test("updates made together are all counted", async () => {
    await Promise.all(Array.from({ length: 10 }, () => db.update<number>("n", (n = 0) => n + 1)));
    expect(await db.get("n")).toBe(10);
  });

  // Every query must give the same answer with an index as without one.
  test("sorting and filtering, with and without an index", async () => {
    const values: unknown[] = [5, -3, 2.5, 5, 0, 1e300, 40, "b", "a", "é", "😀", "\u{ffff}", `${"x".repeat(70)}2`, `${"x".repeat(70)}1`, ...["5", "3", "4", "1", "2", "3"].map((end) => "y".repeat(64) + end), "", true, false, null, [1], { a: 1 }];
    const plain = db.table("plain");
    const fast = db.table("fast");
    const numbers = db.table("numbers");
    const encrypted = options.encryptionKey !== undefined;
    if (encrypted) {
      await expect(fast.index("v")).rejects.toEqual(code("INVALID_VALUE"));
    } else await numbers.index("v");
    for (const [i, v] of values.entries()) {
      await plain.set(`k${i}`, { v });
      await fast.set(`k${i}`, { v });
      if (typeof v === "number") await numbers.set(`k${i}`, { v });
    }
    for (const table of [plain, fast, numbers]) await table.set("none", { w: 1 });
    // Half of it exists before the index and half is written after.
    if (!encrypted) await fast.index("v");
    for (const table of [plain, fast]) {
      await table.set("k0", { v: 6 });
      await table.delete("k6");
      await table.set("late", { v: 7 });
      await table.set("gone", { v: 8 }, { ttl: 1 });
    }
    await new Promise((resolve) => setTimeout(resolve, 5));

    const all = async (table: typeof plain, query: object) => {
      const found = [];
      let cursor: string | undefined;
      do {
        const page = await table.list({ ...query, limit: 3, ...(cursor !== undefined && { cursor }) });
        found.push(...page.entries.map(({ key }) => key));
        cursor = page.cursor;
      } while (cursor !== undefined);
      return found;
    };
    const wanted = [5, 2.5, 0, -100, "a", "", "x".repeat(70), `${"x".repeat(70)}1`, "😀", "\u{ffff}", true, false, null];
    for (const v of wanted) {
      for (const name of ["eq", "ne", "gt", "gte", "lt", "lte"]) {
        const query = { where: { v: { [name]: v } } };
        expect(await all(fast, query), `${name} ${v}`).toEqual(await all(plain, query));
      }
    }
    for (const desc of [false, true]) {
      const order = await all(plain, { sort: "v", desc });
      expect(await all(fast, { sort: "v", desc })).toEqual(order);
      expect(order).toHaveLength(21);
      const ascending = ["k1", "k4", "k2", "k0", "k3", "k6", "k5"];
      expect(await all(numbers, { sort: "v", desc })).toEqual(desc ? ascending.reverse() : ascending);
      for (const where of [{ v: { gte: 1 } }, { v: { gte: "b" } }]) {
        const query = { sort: "v", desc, prefix: "k", where };
        expect(await all(fast, query)).toEqual(await all(plain, query));
      }
      const some = { sort: "v", desc, prefix: "k", where: { v: { gte: 1 } } };
      expect(await all(numbers, some)).toEqual(desc ? ["k5", "k6", "k3", "k0", "k2"] : ["k2", "k0", "k3", "k6", "k5"]);
    }
    await expect(plain.list({ sort: "v", cursor: "k1" })).rejects.toEqual(code("INVALID_VALUE"));
    await expect(plain.list({ desc: true })).rejects.toEqual(code("INVALID_VALUE"));
    const scores = db.table("scores");
    for (const [key, n] of [["a", 1], ["b", 3], ["c", 2]] as const) await scores.set(key, n);
    expect((await scores.list({ sort: true, desc: true, limit: 2 })).entries).toEqual([{ key: "b", value: 3 }, { key: "c", value: 2 }]);

    if (encrypted) return;
    await write(engine().renameTable("fast", "renamed"));
    const renamed = db.table("renamed");
    expect(await all(renamed, { where: { v: 7 } })).toEqual(["late"]);
    await renamed.set("later", { v: 7 });
    expect(await all(renamed, { where: { v: 7 } })).toEqual(["late", "later"]);
    expect(await renamed.dropIndex("v")).toBe(true);
    expect(await renamed.dropIndex("v")).toBe(false);
    expect(await all(renamed, { where: { v: 7 } })).toEqual(["late", "later"]);
    await db.dropTable("numbers");
    await numbers.set("k", { v: 1 });
    expect(await all(numbers, { sort: "v" })).toEqual(["k"]);
  });

  test("watching for changes", async () => {
    await db.set("ann", { balance: 1, name: "Ann" });
    const balances: unknown[] = [];
    const changes: unknown[] = [];
    const stop = await db.watch("ann.balance", (value) => balances.push(value));
    await db.table("logs").watch((change) => changes.push(change));
    // Another connection, as another process would have.
    const other = url ? new RemoteDB({ url, ...options }) : new CubbyDB({ path: Database.backendOf(db).location, ...options });
    await other.set("ann.name", "Annie");
    await other.set("ann.balance", 2);
    await other.table("logs").set("l", 1);
    await expect.poll(() => balances, { timeout: 5000 }).toEqual([2]);
    await expect.poll(() => changes, { timeout: 5000 }).toEqual([{ key: "l", value: 1 }]);
    await other.delete("ann");
    await other.table("logs").delete("l");
    await expect.poll(() => balances, { timeout: 5000 }).toEqual([2, undefined]);
    await expect.poll(() => changes, { timeout: 5000 }).toEqual([{ key: "l", value: 1 }, { key: "l", value: undefined }]);
    stop();
    await other.set("ann.balance", 3);
    await other.table("logs").set("m", 1);
    await expect.poll(() => changes.length, { timeout: 5000 }).toBe(3);
    expect(balances).toHaveLength(2);
    await other.close();
  });

  test("limits and caches", async () => {
    const limits = db.table("limits");
    const results = await Promise.all(Array.from({ length: 5 }, () => limits.limit("ip", { max: 3, per: 1500 })));
    expect(results.filter(({ allowed }) => allowed)).toHaveLength(3);
    expect(results.map(({ remaining }) => remaining).sort()).toEqual([0, 0, 0, 1, 2]);
    const denied = await limits.limit("ip", { max: 3, per: 1500 });
    expect(denied.allowed).toBe(false);
    expect(denied.resetIn).toBeLessThanOrEqual(1500);
    await new Promise((resolve) => setTimeout(resolve, denied.resetIn + 20));
    expect(await limits.limit("ip", { max: 3, per: 1500 })).toMatchObject({ allowed: true, remaining: 2 });
    expect(await limits.history("ip")).toEqual([]);
    await db.set("coins", 5);
    await expect(db.limit("coins", { max: 1, per: 1000 })).rejects.toEqual(code("TYPE_MISMATCH"));
    await expect(limits.limit("x", { max: 0, per: 1000 })).rejects.toEqual(code("INVALID_VALUE"));

    let made = 0;
    const make = async () => ({ n: ++made, at: new Date(0) });
    const both = await Promise.all([db.cache("w", 60_000, make), db.cache("w", 60_000, make)]);
    expect(both).toEqual([{ n: 1, at: "1970-01-01T00:00:00.000Z" }, { n: 1, at: "1970-01-01T00:00:00.000Z" }]);
    expect(await db.cache("w", 60_000, make)).toEqual(both[0]);
    await expect(db.cache("bad", 1000, () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await db.cache("bad", 1000, () => 1)).toBe(1);
  });

  test("expiring keys", async () => {
    await db.set("session", 1, { ttl: 300 });
    await db.set("stays", 1, { ttl: 300 });
    await db.add("session", 1);
    expect(await db.ttl("session")).toBeGreaterThan(0);
    expect(await db.expire("stays", null)).toBe(true);
    expect(await db.ttl("stays")).toBeNull();
    expect(await db.ttl("missing")).toBeUndefined();
    expect(await db.expire("missing", 5)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(await db.get("session")).toBeUndefined();
    expect((await db.list()).entries.map(({ key }) => key)).toEqual(["stays"]);
    expect(await read(engine().tables())).toEqual([{ name: "main", count: 1 }]);
    expect(await db.add("session", 1)).toBe(1);
    expect(await db.ttl("session")).toBeNull();
    await expect(db.set("a.b", 1, { ttl: 5 })).rejects.toEqual(code("INVALID_PATH"));
    await expect(db.set("a", 1, { ttl: 0 })).rejects.toEqual(code("INVALID_VALUE"));
  });

  test("an expired key takes its history with it", async () => {
    for (const key of ["code", "other"]) {
      await db.set(key, "first");
      await db.set(key, "second", key === "code" ? { ttl: 200 } : {});
    }
    expect(await db.history("code")).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 250));
    // Before a write has cleaned up, and after.
    expect(await db.history("code")).toEqual([]);
    await db.set("x", 1);
    expect(await db.history("code")).toEqual([]);
    expect(await db.undo("code")).toBe(false);
    expect(await db.history("other")).toHaveLength(1);
  });

  test("history, undo and restore", async () => {
    for (let i = 0; i <= 12; i++) await db.set("k", { i });
    const versions = await db.history<{ i: number }>("k");
    expect(versions.map(({ value }) => value.i)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
    expect(await db.undo("k")).toBe(true);
    expect(await db.get("k.i")).toBe(11);
    expect(await db.undo("k")).toBe(true);
    expect(await db.get("k.i")).toBe(12);
    expect(await db.restore("k", versions[4]!.version)).toBe(true);
    expect(await db.get("k.i")).toBe(7);
    await db.delete("k");
    expect(await db.undo("k")).toBe(true);
    expect(await db.get("k.i")).toBe(7);
    await db.clearHistory("k");
    expect(await db.history("k")).toEqual([]);
    expect(await db.undo("k")).toBe(false);
    expect(await db.restore("k", 1)).toBe(false);
  });

  test("changing only the expiry keeps the history, and undo brings the expiry back", async () => {
    await db.set("k", "old");
    await db.set("k", "new");
    for (let i = 0; i < 12; i++) await db.expire("k", 60_000 + i);
    expect((await db.history("k")).map(({ value }) => value)).toEqual(["old"]);
    await db.delete("k");
    expect(await db.undo("k")).toBe(true);
    expect(await db.get("k")).toBe("new");
    expect(await db.ttl("k")).toBeGreaterThan(50_000);

    await db.set("short", 1, { ttl: 200 });
    await db.delete("short");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(await db.undo("short")).toBe(false);
    expect(await db.has("short")).toBe(false);
  });

  test("filters", async () => {
    await db.import({
      format: "cubbydb",
      version: 1,
      tables: [{ name: "main", entries: Array.from({ length: 1200 }, (_, i) => ({ key: `k${String(i).padStart(4, "0")}`, value: { i, tags: i % 2 ? ["odd"] : [], name: `n${i}` } })) }],
    });
    const keys = async (options: Parameters<typeof db.list>[0]) => (await db.list(options)).entries.map(({ key }) => key);
    expect(await keys({ where: { i: 5 } })).toEqual(["k0005"]);
    expect(await keys({ where: { i: { gte: 3, lt: 9 }, tags: { contains: "odd" } } })).toEqual(["k0003", "k0005", "k0007"]);
    expect(await keys({ where: { "tags.0": "odd", name: { contains: "99" } } })).toEqual(["k0099", "k0199", "k0299", "k0399", "k0499", "k0599", "k0699", "k0799", "k0899", "k0991", "k0993", "k0995", "k0997", "k0999", "k1099", "k1199"].filter((k) => Number(k.slice(1)) % 2));
    const first = await db.list({ where: { i: { gt: 1100 } }, limit: 60 });
    const second = await db.list({ where: { i: { gt: 1100 } }, limit: 60, cursor: first.cursor! });
    expect([first.entries.length, second.entries.length, second.cursor]).toEqual([60, 39, undefined]);
    await expect(db.list({ where: { i: { near: 5 } as never } })).rejects.toEqual(code("INVALID_VALUE"));
  });

  test("search and table changes, as Studio does them", async () => {
    await db.set("50%_off", "Needle");
    await db.set("other", { deep: "NEEDLE" });
    const search = async (q: string, inValues: boolean) => (await read(engine().search("main", { q, inValues, limit: 10 }))).entries;
    expect((await search("%_O", false)).map(({ key }) => key)).toEqual(["50%_off"]);
    expect(await search("needle", false)).toEqual([]);
    expect(await search("needle", true)).toMatchObject([{ key: "50%_off", type: "string" }, { key: "other", type: "object", preview: '{"deep":"NEEDLE"}' }]);
    await db.set("other", 2);
    await write(engine().renameTable("main", "shop"));
    expect(await db.table("shop").get("other")).toBe(2);
    expect(await db.table("shop").undo("other")).toBe(true);
    await write(engine().dropTable("shop"));
    expect(await db.table("shop").history("other")).toEqual([]);
    expect(await read(engine().tables())).toEqual([]);
  });

  test("export and import", async () => {
    await db.set("a", { n: 1 });
    await db.set("b", 2, { ttl: 60_000 });
    await db.table("__proto__").set("x", "y");
    await db.table("empty").set("x", 1);
    await db.table("empty").delete("x");
    const data = JSON.parse(JSON.stringify(await db.export()));
    const copy = new CubbyDB({ path: ":memory:" });
    await copy.import(data, { preview: true });
    expect(await copy.tables()).toEqual([{ name: "main", count: 0 }]);
    expect(await copy.import(data)).toEqual({ added: 3, replaced: 0, skipped: 0, unchanged: 0 });
    expect(await copy.export()).toEqual(data);
    await copy.close();

    await db.set("a", { n: 2 });
    await db.delete("b");
    expect(await db.import(data, { preview: true })).toEqual({ added: 1, replaced: 1, skipped: 0, unchanged: 1 });
    expect(await db.has("b")).toBe(false);
    expect(await db.import(data, { existing: "skip" })).toEqual({ added: 1, replaced: 0, skipped: 1, unchanged: 1 });
    expect(await db.get("a.n")).toBe(2);
    await db.import(data);
    expect(await db.get("a.n")).toBe(1);
    await db.undo("a");
    expect(await db.get("a.n")).toBe(2);
    data.tables[0].entries.push({ key: "", value: 1 });
    await db.delete("a");
    await expect(db.import(data)).rejects.toEqual(code("INVALID_PATH"));
    expect(await db.has("a")).toBe(false);
    await expect(db.import({ tables: [] } as never)).rejects.toEqual(code("INVALID_VALUE"));
  });
});

test.each(targets.filter(([, , options]) => options.encryptionKey))("the key is checked on %s", async (_name, url) => {
  if (url) await wipe(url);
  const path = tempFile();
  const open = (options: SharedOptions = {}) => (url ? new RemoteDB({ url, ...options }) : new CubbyDB({ path, ...options }));
  const attempt = async (options?: SharedOptions) => {
    const db = open(options);
    try {
      return await db.get("a");
    } finally {
      await db.close();
    }
  };
  const db = open({ encryptionKey: KEY });
  await db.set("a", "secret");
  await db.set("a", "secret2");
  await db.close();
  await expect(attempt()).rejects.toEqual(code("WRONG_KEY"));
  await expect(attempt({ encryptionKey: "a wrong passphrase" })).rejects.toEqual(code("WRONG_KEY"));
  expect(await attempt({ encryptionKey: KEY })).toBe("secret2");

  if (url) await wipe(url);
  const plainPath = tempFile();
  const plain = url ? new RemoteDB({ url }) : new CubbyDB({ path: plainPath });
  await plain.set("a", 1);
  await plain.close();
  const late = async () => (url ? new RemoteDB({ url, encryptionKey: KEY }) : new CubbyDB({ path: plainPath, encryptionKey: KEY })).get("a");
  await expect(late()).rejects.toEqual(code("WRONG_KEY"));
});

describe.each(remotes)("%s only", (_name, url) => {
  let a: RemoteDB;
  let b: RemoteDB;
  beforeEach(async () => {
    await wipe(url);
    a = new RemoteDB({ url });
    b = new RemoteDB({ url, connections: 1 });
  });
  afterEach(() => Promise.all([a.close(), b.close()]));

  test("clients racing to set up and add lose nothing", async () => {
    await Promise.all([a, b].flatMap((db) => Array.from({ length: 100 }, () => db.add("n", 1))));
    expect(await a.get("n")).toBe(200);
  });

  test("transactions save everything or nothing", async () => {
    const total = await a.transaction(async (tx) => {
      await tx.add("alice", -50);
      await tx.table("bank").set("open", true);
      // Made together, still one after another.
      await Promise.all(Array.from({ length: 10 }, () => tx.add("bob", 5)));
      return tx.get("bob");
    });
    expect(total).toBe(50);
    expect(await b.table("bank").get("open")).toBe(true);

    const oops = new Error("oops");
    let leaked: { get(path: string): Promise<unknown> } | undefined;
    await expect(a.transaction(async (tx) => {
      leaked = tx;
      await tx.set("alice", 0);
      throw oops;
    })).rejects.toBe(oops);
    expect(await b.get("alice")).toBe(-50);
    await expect(leaked!.get("alice")).rejects.toEqual(code("CLOSED"));
  });

  test("calls still waiting when a transaction fails are not saved", async () => {
    await a.set("text", "hello");
    await expect(
      a.transaction((tx) => Promise.all([tx.add("text", 1), tx.set("leaked", 1), tx.table("t").set("leaked", 2)])),
    ).rejects.toEqual(code("TYPE_MISMATCH"));
    // The same, for a call nobody waits for.
    await expect(a.transaction(async (tx) => {
      void tx.set("leaked", 3);
      throw new Error("oops");
    })).rejects.toThrow("oops");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await b.export()).tables).toEqual([{ name: "main", entries: [{ key: "text", value: "hello" }] }]);

    await a.transaction(async (tx) => {
      void tx.set("late", 1);
    });
    expect(await b.get("late")).toBe(1);
  });

  test("sync passes on keys that expired in between", async () => {
    const [one, two] = [new CubbyDB({ path: tempFile() }), new CubbyDB({ path: tempFile() })];
    for (const key of ["here", "there", "kept"]) await one.set(key, "forever");
    await one.sync(a);
    await two.sync(b);
    await one.set("here", "brief", { ttl: 50 });
    await one.set("kept", "brief", { ttl: 50 });
    await a.set("there", "brief", { ttl: 50 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Changed after the write that expired, so this one wins.
    await two.set("kept", "newer");
    await two.sync(b);
    await one.sync(a);
    await two.sync(b);
    for (const db of [one, two, a]) expect((await db.list()).entries).toEqual([{ key: "kept", value: "newer" }]);
    expect([await one.sync(a), await two.sync(b)]).toEqual([{ pushed: 0, pulled: 0 }, { pushed: 0, pulled: 0 }]);
    await one.close();
    await two.close();
  });

  test("a database from before history kept expiries is upgraded", async () => {
    await a.set("k", 1);
    await a.set("k", 2);
    const sql = ["ALTER TABLE cubby_history DROP COLUMN expires_at", "UPDATE cubby_meta SET value = '2' WHERE name = 'schema'"];
    if (url.startsWith("mysql")) {
      const pool = createPool(url);
      for (const statement of sql) await pool.query(statement);
      await pool.end();
    } else {
      const client = new pg.Client(url);
      await client.connect();
      for (const statement of sql) await client.query(statement);
      await client.end();
    }
    expect(await b.undo("k")).toBe(true);
    expect(await b.get("k")).toBe(1);
  });

  test("a held lock gives DATABASE_BUSY after about 5 seconds", async () => {
    await a.set("x", 1);
    await b.get("x");
    let error: unknown;
    await a.transaction(async (tx) => {
      await tx.set("x", 2);
      error = await b.set("x", 3).catch((reason: unknown) => reason);
    });
    expect(error).toEqual(code("DATABASE_BUSY"));
    expect(await b.get("x")).toBe(2);
  });

  test("sync between two devices settles on the latest change", async () => {
    const [one, two] = [new CubbyDB({ path: tempFile() }), new CubbyDB({ path: tempFile(), encryptionKey: KEY })];
    const nothing = { pushed: 0, pulled: 0 };
    await one.set("shared", "one");
    await one.set("gone", 1);
    await one.set("timed", 1, { ttl: 60_000 });
    await one.table("t").set("x", 1);
    expect(await one.sync(a)).toEqual({ pushed: 4, pulled: 0 });
    expect(await one.sync(a)).toEqual(nothing);
    expect(await two.sync(b)).toEqual({ pushed: 0, pulled: 4 });
    expect(await two.export()).toEqual(await one.export());

    // Both change the same key; the later one wins and the other is kept in history.
    await one.set("shared", "earlier");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await two.set("shared", "later");
    await two.delete("gone");
    await two.set("only two", 2);
    await one.sync(a);
    await two.sync(b);
    await one.sync(a);
    expect(await one.get("shared")).toBe("later");
    expect((await one.history("shared")).map(({ value }) => value)).toContain("earlier");
    expect(await one.has("gone")).toBe(false);
    expect(await one.export()).toEqual(await two.export());

    const local = Database.backendOf(one);
    await local.write(local.engine.renameTable("t", "renamed"));
    await one.sync(a);
    await two.sync(b);
    expect(await two.table("renamed").get("x")).toBe(1);
    expect(await two.table("t").has("x")).toBe(false);

    for (const [db, remote] of [[one, a], [two, b], [one, a], [two, b]] as const) await db.sync(remote);
    expect([await one.sync(a), await two.sync(b)]).toEqual([nothing, nothing]);
    expect((await a.export()).tables.flatMap(({ entries }) => entries).length).toBe(4);

    // A server that lost its data gets everything back.
    await a.close();
    await b.close();
    await wipe(url);
    a = new RemoteDB({ url });
    b = new RemoteDB({ url });
    expect(await one.sync(a)).toEqual({ pushed: 4, pulled: 0 });
    await one.close();
    await two.close();
  });

  test("Studio opens it without showing the password", async () => {
    await a.set("k", 1);
    const studio = await startStudio({ database: url, port: 0 });
    const base = `http://127.0.0.1:${studio.port}`;
    const signIn = await fetch(studio.link, { redirect: "manual" });
    const headers = { Cookie: signIn.headers.get("set-cookie")!.split(";")[0]!, Origin: base, "Content-Type": "application/json" };
    const info = await (await fetch(`${base}/api/tables`, { headers })).json();
    expect(info).toMatchObject({ isFile: false, readOnly: false, tables: [{ name: "main", count: 1 }] });
    expect(info.database).not.toContain("@");
    const path = `${base}/api/tables/main/entries/k`;
    const { version } = await (await fetch(path, { headers })).json();
    const save = (expectedVersion: number) => fetch(path, { method: "PUT", headers, body: JSON.stringify({ json: "2", expectedVersion }) });
    expect((await save(version)).status).toBe(200);
    expect((await save(version)).status).toBe(409);
    expect(await b.get("k")).toBe(2);
    await studio.close();
  });

  test("a change made while syncing is not lost", async () => {
    const db = new CubbyDB({ path: tempFile() });
    await a.set("k", "server");
    const running = db.sync(a);
    const writer = (async () => {
      for (let i = 0; i < 50; i++) {
        await db.set("k", i);
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    })();
    await Promise.all([running, writer]);
    await db.sync(a);
    await db.sync(a);
    expect([await db.get("k"), await b.get("k")]).toEqual([49, 49]);
    await db.close();
  });
});
