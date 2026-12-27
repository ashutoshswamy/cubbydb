// Measures the PRD targets on 100,000 entries of about 1 KB.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CubbyDB } from "../dist/core/index.js";
import { Local } from "../dist/core/local.js";

const dir = mkdtempSync(join(tmpdir(), "cubby-bench-"));
const path = join(dir, "bench.sqlite");
const N = 100_000;
const db = new CubbyDB({ path });
const value = (i) => ({ id: i, name: `Player ${i}`, bio: "lorem ipsum ".repeat(80) });

await db.transaction((tx) => {
  for (let i = 0; i < N; i++) tx.set(`user_${i}`, value(i));
});

async function p95(label, target, runs, fn) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn(i);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(`${label.padEnd(28)} p95 ${times[Math.floor(runs * 0.95)].toFixed(3)} ms   target < ${target} ms`);
}

const random = () => `user_${Math.floor(Math.random() * N)}`;
await p95("get", 1, 5000, () => db.get(random()));
await p95("set", 10, 2000, (i) => db.set(random(), value(i)));
const local = new Local(path);
const { engine } = local;
await p95("table list with counts", 300, 20, () => local.read(engine.tables()));
await p95("key search, no match", 300, 20, () => local.read(engine.search("main", { q: "zzz", limit: 100 })));
await p95("key and value search", "-", 10, () => local.read(engine.search("main", { q: "zzz", inValues: true, limit: 100 })));
await p95("field filter, no match", "-", 5, () => db.list({ where: { id: -1 } }));
local.close();
await db.close();
rmSync(dir, { recursive: true });
