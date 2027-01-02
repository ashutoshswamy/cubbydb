import { request } from "node:http";
import { beforeEach, describe, expect, test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { hashPassword } from "../../src/core/crypto.js";
import { CubbyDB, Database } from "../../src/core/index.js";
import { startStudio, type Studio } from "../../src/server/index.js";
import { tempFile } from "../tmp.js";

let studio: Studio;
let db: CubbyDB;
let headers: Record<string, string>;

async function open(readOnly = false) {
  const file = tempFile();
  db = new CubbyDB({ path: file });
  await db.set("a", { n: 1 });
  studio = await startStudio({ database: file, port: 0, readOnly });
  const response = await fetch(studio.link, { redirect: "manual" });
  headers = { Origin: `http://127.0.0.1:${studio.port}`, Cookie: response.headers.get("set-cookie")!.split(";")[0]! };
  return response;
}

// node:http, because fetch does not let a caller set Host.
function call(method: string, path: string, body?: unknown, extra: Record<string, string | undefined> = {}) {
  return new Promise<{ status: number; body: any; headers: Record<string, unknown> }>((resolve, reject) => {
    const all: Record<string, string | undefined> = { ...headers, "Content-Type": "application/json", ...extra };
    for (const name of Object.keys(all)) if (all[name] === undefined) delete all[name];
    const req = request({ host: "127.0.0.1", port: studio.port, method, path, headers: all as Record<string, string> }, (res) => {
      let text = "";
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => {
        const isJson = res.headers["content-type"]?.startsWith("application/json");
        resolve({ status: res.statusCode!, body: isJson ? JSON.parse(text) : text, headers: res.headers });
      });
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
  });
}

const refused = (status: number, code: string) => expect.objectContaining({ status, body: expect.objectContaining({ error: expect.objectContaining({ code }) }) });

describe("read and write", () => {
  beforeEach(async () => {
    await open();
    return async () => {
      await studio.close();
      await db.close();
    };
  });

  test("the link works once and gives a strict cookie", async () => {
    const again = await fetch(studio.link, { redirect: "manual" });
    expect(again.status).toBe(401);
    const signedIn = await fetch(studio.link, { redirect: "manual", headers });
    expect(signedIn.status).toBe(303);
  });

  test("every API route refuses a missing or wrong session", async () => {
    const routes = [
      ["GET", "/api/tables"], ["POST", "/api/tables"], ["PATCH", "/api/tables/main"], ["DELETE", "/api/tables/main"],
      ["GET", "/api/tables/main/entries"], ["GET", "/api/tables/main/entries/a"],
      ["GET", "/api/tables/main/entries/a/history"], ["POST", "/api/tables/main/entries/a/history"], ["POST", "/api/import"],
      ["GET", "/api/export"], ["GET", "/api/backup"], ["GET", "/api/events"], ["DELETE", "/api/session"],
      ["PUT", "/api/tables/main/entries/a"], ["DELETE", "/api/tables/main/entries/a?expectedVersion=1"],
    ] as const;
    for (const [method, path] of routes) {
      expect(await call(method, path, undefined, { Cookie: undefined })).toEqual(refused(401, "NO_SESSION"));
      expect(await call(method, path, undefined, { Cookie: `cubby_session_${studio.port}=wrong` })).toEqual(refused(401, "NO_SESSION"));
      expect(await call(method, path, undefined, { Host: `evil.example:${studio.port}` })).toEqual(refused(403, "BAD_HOST"));
      if (method === "GET") continue;
      expect(await call(method, path, undefined, { Origin: "http://evil.example" })).toEqual(refused(403, "BAD_ORIGIN"));
      expect(await call(method, path, undefined, { Origin: `http://127.0.0.1:${studio.port + 1}` })).toEqual(refused(403, "BAD_ORIGIN"));
      expect(await call(method, path, undefined, { Origin: undefined })).toEqual(refused(403, "BAD_ORIGIN"));
    }
    expect(await call("GET", "/", undefined, { Host: "evil.example" })).toEqual(refused(403, "BAD_HOST"));
    expect(await db.get("a")).toEqual({ n: 1 });
  });

  test("the page has a strict policy, no CORS, and serves nothing outside its folder", async () => {
    const page = await call("GET", "/");
    expect(page.status).toBe(200);
    const policy = page.headers["content-security-policy"] as string;
    expect(policy).toContain("default-src 'none'; script-src 'self'");
    expect(page.body).toContain(/nonce-([^']+)/.exec(policy)![1]);
    expect(page.headers["access-control-allow-origin"]).toBeUndefined();
    for (const path of ["/../server/index.js", "/%2e%2e/server/index.js", "/..%2fserver%2findex.js", "//etc/passwd"]) {
      expect((await call("GET", path)).status, path).toBe(404);
    }
  });

  test("tables: create, rename, delete and their errors", async () => {
    expect((await call("GET", "/api/tables")).body).toMatchObject({ readOnly: false, tables: [{ name: "main", count: 1 }] });
    expect((await call("POST", "/api/tables", { name: "a/b ü" })).status).toBe(200);
    expect(await call("POST", "/api/tables", { name: "main" })).toEqual(refused(409, "TABLE_EXISTS"));
    expect(await call("POST", "/api/tables", { name: "" })).toEqual(refused(400, "INVALID_PATH"));
    expect(await call("PATCH", "/api/tables/main", { name: "a/b ü" })).toEqual(refused(409, "TABLE_EXISTS"));
    expect(await call("PATCH", "/api/tables/nope", { name: "x" })).toEqual(refused(404, "NOT_FOUND"));
    expect((await call("PATCH", "/api/tables/main", { name: "players" })).status).toBe(200);
    expect(await db.table("players").get("a.n")).toBe(1);
    expect((await call("DELETE", `/api/tables/${encodeURIComponent("a/b ü")}`)).status).toBe(200);
    expect((await call("DELETE", "/api/tables/players")).status).toBe(200);
    expect(await call("DELETE", "/api/tables/players")).toEqual(refused(404, "NOT_FOUND"));
    expect((await call("GET", "/api/tables")).body.tables).toEqual([]);
  });

  test("list, search and paging", async () => {
    await db.set("50%_off", "needle");
    await db.set("50xxoff", { deep: "NEEDLE" });
    const keys = async (query: string) => (await call("GET", `/api/tables/main/entries?${query}`)).body.entries.map((e: any) => e.key);
    expect(await keys("")).toEqual(["50%_off", "50xxoff", "a"]);
    expect(await keys("q=%25_")).toEqual(["50%_off"]);
    expect(await keys("q=needle")).toEqual([]);
    expect(await keys("q=needle&inValues=true")).toEqual(["50%_off", "50xxoff"]);
    const first = (await call("GET", "/api/tables/main/entries?limit=2")).body;
    expect(first.entries[1]).toMatchObject({ type: "object", preview: '{"deep":"NEEDLE"}' });
    expect(await keys(`cursor=${first.cursor}`)).toEqual(["a"]);
    expect(await call("GET", "/api/tables/main/entries?limit=0")).toEqual(refused(400, "BAD_REQUEST"));
    expect(await call("GET", "/api/tables/nope/entries")).toEqual(refused(404, "NOT_FOUND"));
  });

  test("entries: save, conflict, create and delete", async () => {
    const path = "/api/tables/main/entries/a";
    const { version } = (await call("GET", path)).body;
    const saved = await call("PUT", path, { json: '{"n":2}', expectedVersion: version });
    expect(saved.body).toMatchObject({ key: "a", value: { n: 2 } });
    expect(saved.body.version).toBeGreaterThan(version);

    const stale = await call("PUT", path, { json: "3", expectedVersion: version });
    expect(stale).toEqual(refused(409, "CONFLICT"));
    expect(stale.body.current).toEqual(saved.body);
    expect(await call("DELETE", `${path}?expectedVersion=${version}`)).toEqual(refused(409, "CONFLICT"));
    expect(await call("PUT", path, { json: "3", expectedVersion: null })).toEqual(refused(409, "CONFLICT"));
    expect(await call("PUT", path, { json: "3" })).toEqual(refused(400, "BAD_REQUEST"));
    expect(await call("DELETE", path)).toEqual(refused(400, "BAD_REQUEST"));

    // Deleted and recreated by the app: still a conflict.
    await db.delete("a");
    await db.set("a", { n: 2 });
    expect(await call("PUT", path, { json: "3", expectedVersion: saved.body.version })).toEqual(refused(409, "CONFLICT"));
    expect(await db.get("a")).toEqual({ n: 2 });

    const odd = `/api/tables/main/entries/${encodeURIComponent("x/y.z?#%")}`;
    const made = await call("PUT", odd, { json: "true", expectedVersion: null });
    expect(await db.get(["x/y.z?#%"])).toBe(true);
    expect((await call("DELETE", `${odd}?expectedVersion=${made.body.version}`)).status).toBe(200);
    expect(await call("GET", odd)).toEqual(refused(404, "NOT_FOUND"));
    expect(await call("PUT", "/api/tables/nope/entries/a", { json: "1", expectedVersion: null })).toEqual(refused(404, "NOT_FOUND"));
  });

  test("bad values and requests are refused", async () => {
    const put = (json: unknown) => call("PUT", "/api/tables/main/entries/new", { json, expectedVersion: null });
    expect(await put("{oops")).toEqual(refused(400, "INVALID_VALUE"));
    expect(await put("1e999")).toEqual(refused(400, "INVALID_VALUE"));
    expect(await put('{"id": 123456789012345678}')).toEqual(refused(400, "INVALID_VALUE"));
    expect(await put(5)).toEqual(refused(400, "BAD_REQUEST"));
    expect(await put(JSON.stringify("x".repeat(5 * 1024 * 1024)))).toEqual(refused(413, "VALUE_TOO_LARGE"));
    expect(await call("PUT", "/api/tables/main/entries/new", "{", {})).toEqual(refused(400, "BAD_REQUEST"));
    expect(await call("PUT", "/api/tables/main/entries/new", "{}", { "Content-Type": "text/plain" })).toEqual(refused(415, "BAD_REQUEST"));
    expect(await call("GET", "/api/tables/%ff/entries")).toEqual(refused(400, "BAD_REQUEST"));
    expect(await call("GET", "/api/nope")).toEqual(refused(404, "NOT_FOUND"));
    expect(await db.has("new")).toBe(false);
    expect((await put("[0, -0, 9007199254740992, 1e21]")).status).toBe(200);
  });
});

test("history, expiry, import, export, backup and live events", async () => {
  await open();
  const path = "/api/tables/main/entries/a";
  await db.set("a", 2);
  const { versions } = (await call("GET", `${path}/history`)).body;
  expect(versions).toMatchObject([{ value: { n: 1 } }]);
  const { version } = (await call("GET", path)).body;
  const restore = (expectedVersion: unknown) => call("POST", `${path}/history`, { version: versions[0].version, expectedVersion });
  expect(await restore(version - 1)).toEqual(refused(409, "CONFLICT"));
  expect((await restore(version)).body.value).toEqual({ n: 1 });
  await db.delete("a");
  const back = await restore(null);
  expect(back.body.value).toEqual({ n: 1 });

  const expiresAt = Date.now() + 60_000;
  const timed = await call("PUT", path, { json: "3", expectedVersion: back.body.version, expiresAt });
  expect(timed.body.expiresAt).toBe(expiresAt);
  const kept = await call("PUT", path, { json: "4", expectedVersion: timed.body.version });
  expect(kept.body.expiresAt).toBe(expiresAt);
  expect(await call("PUT", path, { json: "4", expectedVersion: kept.body.version, expiresAt: 5 })).toEqual(refused(400, "INVALID_VALUE"));

  const exported = (await call("GET", "/api/export")).body;
  exported.tables[0].entries.push({ key: "new", value: { x: 1 } });
  const load = (preview: boolean) => call("POST", "/api/import", { json: JSON.stringify(exported), existing: "replace", preview });
  expect((await load(true)).body).toEqual({ added: 1, replaced: 0, skipped: 0, unchanged: 1 });
  expect(await db.has("new")).toBe(false);

  const events = await fetch(`http://127.0.0.1:${studio.port}/api/events`, { headers });
  const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
  expect((await reader.read()).value).toBe(": connected\n\n");
  await new Promise((resolve) => setTimeout(resolve, 100));
  const start = Date.now();
  expect((await load(false)).body.added).toBe(1);
  expect((await reader.read()).value).toMatch(/^data: \d+/);
  expect(Date.now() - start).toBeLessThan(1500);
  expect((await call("GET", "/api/tables/main/entries?where=" + encodeURIComponent('{"x":{"gte":1}}'))).body.entries).toMatchObject([{ key: "new" }]);
  await reader.cancel();

  const copy = tempFile();
  writeFileSync(copy, Buffer.from(await (await fetch(`http://127.0.0.1:${studio.port}/api/backup`, { headers })).arrayBuffer()));
  const raw = new DatabaseSync(copy);
  expect(raw.prepare("SELECT count(*) AS n FROM cubby_entries").get()).toEqual({ n: 2 });
  raw.close();
  await studio.close();
  await db.close();
});

test("accounts: sign in, roles, sign out, removal and a public address", async () => {
  const file = tempFile();
  db = new CubbyDB({ path: file });
  await db.set("a", 1);
  const backend = Database.backendOf(db);
  await expect(startStudio({ database: file, port: 0, publicUrl: "https://studio.example.com" })).rejects.toThrow("account");
  const save = async (name: string, role: "viewer" | "editor", password: string) =>
    backend.write(backend.engine.saveUser({ name, role, password: await hashPassword(password) }));
  await save("ann", "editor", "password-ann");
  await save("vic", "viewer", "password-vic");
  await expect(startStudio({ database: file, port: 0, publicUrl: "http://studio.example.com" })).rejects.toThrow("https");

  studio = await startStudio({ database: file, port: 0, publicUrl: "https://studio.example.com" });
  expect(studio.link).toBe("https://studio.example.com");
  headers = { Host: "studio.example.com", Origin: "https://studio.example.com" };
  const signIn = (name: string, password: string) => call("POST", "/api/session", { name, password });
  expect(await call("GET", "/api/tables")).toEqual(refused(401, "SIGN_IN"));
  expect(await call("GET", "/", undefined, { Host: `127.0.0.1:${studio.port}` })).toEqual(refused(403, "BAD_HOST"));
  expect((await call("GET", "/open?token=")).status).toBe(404);
  expect(await signIn("ann", "wrong")).toEqual(refused(401, "SIGN_IN"));
  expect(await signIn("nobody", "password-ann")).toEqual(refused(401, "SIGN_IN"));
  expect(await call("POST", "/api/session", { name: "ann", password: "password-ann" }, { Origin: "https://evil.example" })).toEqual(refused(403, "BAD_ORIGIN"));

  const cookieFor = async (name: string) => {
    const cookie = ((await signIn(name, `password-${name}`)).headers["set-cookie"] as string[])[0]!;
    expect(cookie).toMatch(/^__Host-cubby_session=.+HttpOnly; SameSite=Strict; Path=\/;.+Secure$/);
    return { Cookie: cookie.split(";")[0]! };
  };
  const [ann, vic] = [await cookieFor("ann"), await cookieFor("vic")];
  expect((await call("GET", "/api/tables", undefined, vic)).body).toMatchObject({ user: "vic", readOnly: true });
  expect((await call("GET", "/api/tables/main/entries/a", undefined, vic)).status).toBe(200);
  for (const [method, path] of [["PUT", "/api/tables/main/entries/a"], ["POST", "/api/import"], ["DELETE", "/api/tables/main"], ["GET", "/api/backup"]] as const) {
    expect(await call(method, path, undefined, vic), path).toEqual(refused(403, "READ_ONLY"));
  }
  expect((await call("PUT", "/api/tables/main/entries/a", { json: "2", expectedVersion: 1 }, ann)).status).toBe(200);

  await save("vic", "viewer", "changed-password");
  expect(await call("GET", "/api/tables", undefined, vic)).toEqual(refused(401, "SIGN_IN"));
  expect((await call("DELETE", "/api/session", undefined, ann)).status).toBe(200);
  expect(await call("GET", "/api/tables", undefined, ann)).toEqual(refused(401, "SIGN_IN"));
  const again = await cookieFor("ann");
  await backend.write(backend.engine.removeUser("ann"));
  expect(await call("GET", "/api/tables", undefined, again)).toEqual(refused(401, "SIGN_IN"));
  await studio.close();
  await db.close();
});

test("wrong passwords are limited for each address", async () => {
  const file = tempFile();
  db = new CubbyDB({ path: file });
  const backend = Database.backendOf(db);
  await backend.write(backend.engine.saveUser({ name: "ann", role: "editor", password: await hashPassword("password-ann") }));
  studio = await startStudio({ database: file, port: 0, publicUrl: "https://studio.example.com" });
  headers = { Host: "studio.example.com", Origin: "https://studio.example.com" };
  const signIn = async (from: string | undefined, password = "password-ann") =>
    (await call("POST", "/api/session", { name: "ann", password }, { "X-Forwarded-For": from })).status;
  // Signing in correctly does not count. The addresses before the last one are made up by the visitor.
  expect(await signIn("203.0.113.5")).toBe(200);
  for (const from of [(i: number) => `10.0.0.${i}, 203.0.113.5`, (i: number) => `2001:db8:0:1::${i}`]) {
    const tries = await Promise.all(Array.from({ length: 11 }, (_, i) => signIn(from(i + 1), "wrong")));
    expect(tries.filter((status) => status === 401)).toHaveLength(10);
    expect(tries.filter((status) => status === 429)).toHaveLength(1);
  }
  expect(await signIn("203.0.113.5")).toBe(429);
  expect(await signIn("::ffff:203.0.113.5")).toBe(429);
  expect(await signIn("2001:db8:0:1:ffff::1")).toBe(429);
  for (const other of ["203.0.113.6", "::ffff:203.0.113.6", "2001:db8:0:2::1", "2001:db8::1", undefined]) expect(await signIn(other), other).toBe(200);
  await studio.close();
  await db.close();
});

test("--read-only is enforced by the server", async () => {
  await open(true);
  expect((await call("GET", "/api/tables")).body.readOnly).toBe(true);
  expect((await call("GET", "/api/tables/main/entries/a")).body.value).toEqual({ n: 1 });
  expect(await call("PUT", "/api/tables/main/entries/a", { json: "2", expectedVersion: 1 })).toEqual(refused(403, "READ_ONLY"));
  expect(await call("DELETE", "/api/tables/main/entries/a?expectedVersion=1")).toEqual(refused(403, "READ_ONLY"));
  expect(await call("POST", "/api/tables", { name: "x" })).toEqual(refused(403, "READ_ONLY"));
  expect(await call("DELETE", "/api/tables/main")).toEqual(refused(403, "READ_ONLY"));
  expect(await db.get("a")).toEqual({ n: 1 });
  await studio.close();
  await db.close();
});
