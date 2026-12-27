// These use the built package in dist, as a real app would.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { CubbyDB } from "../../src/core/index.js";
import { tempFile } from "../tmp.js";

const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));
const start = (mode: string, path: string) => spawn(process.execPath, [worker, mode, path], { stdio: ["ignore", "pipe", "inherit"] });

test.concurrent("two processes adding 10,000 times each lose nothing", { timeout: 300_000 }, async ({ expect, onTestFinished }) => {
  // Neither creates the file first, so this also covers racing to set it up.
  const path = tempFile(onTestFinished);
  const exits = await Promise.all([1, 2].map(() => once(start("add", path), "exit")));
  expect(exits.map(([code]) => code)).toEqual([0, 0]);
  const db = new CubbyDB({ path });
  expect(await db.get("n")).toBe(20_000);
  await db.close();
});

test.concurrent("killing a writer 100 times never leaves invalid data", { timeout: 300_000 }, async ({ expect, onTestFinished }) => {
  const path = tempFile(onTestFinished);
  let last = 0;
  for (let round = 0; round < 100; round++) {
    const child = start("write", path);
    await once(child.stdout, "data");
    await sleep(Math.random() * 40);
    child.kill("SIGKILL");
    await once(child, "exit");

    const raw = new DatabaseSync(path);
    expect(raw.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    raw.close();
    const db = new CubbyDB({ path });
    const [a, b] = [await db.get<{ i: number }>("a"), await db.get<{ i: number }>("b")];
    expect(a).toEqual(b);
    last = Math.max(last, a?.i ?? 0);
    await db.close();
  }
  expect(last).toBeGreaterThan(0);
});

test.concurrent("a backup taken during heavy writes opens correctly", { timeout: 60_000 }, async ({ expect, onTestFinished }) => {
  const path = tempFile(onTestFinished);
  const child = start("write", path);
  await once(child.stdout, "data");
  const db = new CubbyDB({ path });
  for (let i = 0; i < 20; i++) {
    await sleep(20);
    await db.backup(`${path}.${i}`);
    const copy = new CubbyDB({ path: `${path}.${i}` });
    expect(await copy.get("a")).toEqual(await copy.get("b"));
    await copy.close();
  }
  await db.close();
  child.kill("SIGKILL");
  await once(child, "exit");
});
