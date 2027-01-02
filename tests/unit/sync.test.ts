// Sync between two files, which needs no server, and the removal of old deletion notes.
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CubbyDB, Database } from "../../src/core/index.js";
import { sync } from "../../src/core/sync.js";
import { tempFile } from "../tmp.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);

let paths: string[];
let dbs: CubbyDB[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  paths = [tempFile(), tempFile(), tempFile()];
  dbs = paths.map((path) => new CubbyDB({ path }));
});
afterEach(async () => {
  vi.useRealTimers();
  for (const db of dbs) await db.close();
});

const exchange = (local: CubbyDB, server: CubbyDB) => sync(Database.backendOf(local), Database.backendOf(server));
const keys = async (db: CubbyDB) => (await db.list()).entries.map(({ key }) => key);
function notes(path: string): number {
  const raw = new DatabaseSync(path);
  const { n } = raw.prepare("SELECT count(*) AS n FROM cubby_deletions").get() as { n: number };
  raw.close();
  return n;
}
/** Writes now and again, as a busy app does, so that old notes are removed. */
async function use(db: CubbyDB, days: number) {
  for (let day = 0; day < days; day += 10) {
    pass(10 * DAY);
    await db.add("used", 1);
  }
}

test("a file that never syncs soon forgets what was deleted or expired", async () => {
  const [db] = dbs as [CubbyDB];
  for (let i = 0; i < 20; i++) await db.set(`k${i}`, i, { ttl: 1000 });
  pass(2000);
  await db.set("x", 1);
  expect(notes(paths[0]!)).toBe(20);
  for (let i = 0; i < 2; i++) {
    pass(HOUR);
    await db.set("x", i);
  }
  expect(notes(paths[0]!)).toBe(0);
});

test("a file that syncs keeps its notes for 30 days", async () => {
  const [one, server] = dbs as [CubbyDB, CubbyDB];
  await one.set("a", 1);
  await exchange(one, server);
  await one.delete("a");
  await use(one, 20);
  expect(notes(paths[0]!)).toBe(1);
  await use(one, 60);
  expect(notes(paths[0]!)).toBe(0);
});

test.each(["server", "device"])("deletions reach the other side after the %s has forgotten them", async (side) => {
  const [one, server, two] = dbs as [CubbyDB, CubbyDB, CubbyDB];
  for (const key of ["gone", "stays", "edited"]) await one.set(key, 1);
  await server.set("gone too", 1);
  await two.set("from two", 1);
  await exchange(two, server);
  await exchange(one, server);
  const [active, idle, path] = side === "server" ? [server, one, paths[1]!] : [one, server, paths[0]!];
  // "gone" began on the device and "gone too" on the server.
  for (const key of ["gone", "gone too", "edited"]) await active.delete(key);
  await use(active, 100);
  expect(notes(path)).toBe(0);
  await idle.set("edited", 2);
  await idle.set("new", 1);

  await exchange(one, server);
  const expected = ["edited", "from two", "new", "stays", "used"];
  expect(await keys(one)).toEqual(expected);
  expect(await keys(server)).toEqual(expected);
  expect(await exchange(one, server)).toEqual({ pushed: 0, pulled: 0 });
  // The third device hears about it as well, and brings nothing back.
  await exchange(two, server);
  expect(await keys(two)).toEqual(expected);
  await exchange(one, server);
  expect(await keys(one)).toEqual(expected);
});

test("a first sync deletes nothing, even if both sides have forgotten deletions", async () => {
  const [one, server] = dbs as [CubbyDB, CubbyDB];
  for (const [db, key] of [[one, "mine"], [server, "theirs"]] as const) {
    await db.set(key, 1);
    await db.set("x", 1);
    await db.delete("x");
    await use(db, 100);
  }
  await exchange(one, server);
  expect(await keys(one)).toEqual(["mine", "theirs", "used"]);
  expect(await keys(server)).toEqual(["mine", "theirs", "used"]);
});

test("a wrong clock does not remove notes early", async () => {
  const [db] = dbs as [CubbyDB];
  pass(100 * DAY);
  await db.set("a", 1);
  pass(-100 * DAY);
  const again = new CubbyDB({ path: paths[0]! });
  await again.delete("a");
  pass(2000);
  await again.set("b", 1);
  expect(notes(paths[0]!)).toBe(1);
  await again.close();
});
