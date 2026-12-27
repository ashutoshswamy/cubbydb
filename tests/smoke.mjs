// Checks an installed copy: node smoke.mjs, run from a folder where cubbydb is installed.
import assert from "node:assert/strict";
import { execSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(join(process.cwd(), "smoke.cjs"));
const esm = await import(pathToFileURL(resolve("node_modules/cubbydb/dist/core/index.js")).href);
const cjs = require("cubbydb");
const installed = readdirSync("node_modules").filter((name) => !name.startsWith("."));
assert.deepEqual(installed, ["cubbydb"], "no other runtime packages");

const path = "data/smoke.sqlite";
for (const { CubbyDB } of [esm, cjs]) {
  const db = new CubbyDB({ path });
  await db.add("user.balance", 50);
  await db.close();
}
const db = new cjs.CubbyDB({ path });
assert.equal(await db.get("user.balance"), 100);
await db.close();

assert.match(execSync("npx cubbydb --version").toString(), /^\d+\.\d+\.\d+/);
const cli = resolve("node_modules/cubbydb/dist/cli/index.js");
const run = (args, env = {}) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args], { env: { ...process.env, ...env } });
  return { status, out: stdout.toString().trim(), err: stderr.toString() };
};
assert.equal(run(["backup", path, "data/copy.sqlite"]).status, 0);
assert.equal(run(["export", path, "data/out.json"]).status, 0);
assert.notEqual(run(["export", path, "data/out.json"]).status, 0, "never overwrites");
writeFileSync("data/in.csv", "email,coins\nann@example.com,5\n");
assert.match(run(["import", "data/copy.sqlite", "data/in.csv", "--table", "players", "--key", "email"]).out, /^Imported: 1 added/);
assert.match(run(["export", "data/copy.sqlite"]).out, /"coins": 5/);
const key = { CUBBYDB_KEY: "correct horse battery" };
assert.match(run(["import", "data/secret.sqlite", "data/out.json", "--dry-run"], key).out, /^Would import: 1 added/);
assert.match(run(["import", "data/secret.sqlite", "data/out.json"], key).out, /^Imported: 1 added/);
assert.match(run(["export", "data/secret.sqlite"]).err, /encrypted/);
assert.match(run(["export", "data/secret.sqlite"], key).out, /"balance": 100/);
assert.equal(run(["user", "add", "data/copy.sqlite", "vic", "--role", "viewer"], { CUBBYDB_PASSWORD: "long enough" }).status, 0);
assert.equal(run(["user", "list", "data/copy.sqlite"]).out, "vic\tviewer");
assert.equal(run(["user", "remove", "data/copy.sqlite", "vic"]).status, 0);
assert.match(run(["sync", path, "postgres://x@127.0.0.1:1/x"]).err, /npm i pg/);
const missing = spawnSync(process.execPath, [cli, "studio", "missing.sqlite"]);
assert.equal(missing.status, 1);
assert.match(missing.stderr.toString(), /No file at/);
assert.ok(!existsSync("missing.sqlite"));

const studio = spawn(process.execPath, [cli, "studio", path, "--no-open"], { stdio: ["ignore", "pipe", "inherit"] });
let output = "";
for await (const chunk of studio.stdout) {
  output += chunk;
  if (output.includes("Ctrl+C")) break;
}
const link = /http:\S+/.exec(output)[0];
const signIn = await fetch(link, { redirect: "manual" });
const cookie = signIn.headers.get("set-cookie").split(";")[0];
const { tables } = await (await fetch(new URL("/api/tables", link), { headers: { cookie } })).json();
assert.deepEqual(tables, [{ name: "main", count: 1 }]);
assert.match(await (await fetch(new URL("/", link))).text(), /CubbyDB Studio/);
studio.kill();
console.log(`Smoke test passed on Node ${process.versions.node}, ${process.platform}`);
