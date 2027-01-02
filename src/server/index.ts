import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isIPv4, isIPv6, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { CubbyError, type CubbyErrorCode } from "../core/errors.js";
import type { Backend } from "../core/backend.js";
import { checkPassword, hashPassword } from "../core/crypto.js";
import type { Row, User } from "../core/engine.js";
import type { Where } from "../core/filter.js";
import { Local } from "../core/local.js";
import { checkName } from "../core/path.js";
import { isRemoteUrl, Remote } from "../core/remote.js";
import type { Step } from "../core/steps.js";
import { encode } from "../core/value.js";
import { parseExact, roundedMessage } from "../core/json.js";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 5111;
const PAGE_SIZE = 100;
const SESSION_MS = 12 * 60 * 60 * 1000;
/** Wrong passwords allowed from one address in each period. */
const MAX_ATTEMPTS = 10;
const ATTEMPTS_MS = 15 * 60 * 1000;
const MAX_IMPORT_BYTES = 200 * 1024 * 1024;

export interface StudioOptions {
  /** A file path, or a Postgres or MySQL URL. */
  database: string;
  encryptionKey?: string | undefined;
  /** Without one, a free port is used if the default is taken. */
  port?: number | undefined;
  readOnly?: boolean;
  /** The https:// address of a reverse proxy in front of Studio. Needs at least one account. */
  publicUrl?: string | undefined;
}

export interface Studio {
  /** Works once, then becomes a session cookie. With accounts, it is the sign-in page. */
  link: string;
  /** Whether people sign in with a name and password. */
  accounts: boolean;
  port: number;
  close(): Promise<void>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: object = {},
  ) {
    super(message);
  }
}

const STATUS: Partial<Record<CubbyErrorCode, number>> = {
  INVALID_PATH: 400,
  INVALID_VALUE: 400,
  VALUE_TOO_LARGE: 413,
  DATABASE_BUSY: 503,
  TYPE_MISMATCH: 400,
  NEWER_SCHEMA: 400,
};

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Reading the folder once means a request can never name a file outside it. */
function loadAssets(): Map<string, Buffer> {
  // Resolves to the same folder from src/server and dist/server.
  const root = fileURLToPath(new URL("../../dist/studio/", import.meta.url));
  const assets = new Map<string, Buffer>();
  for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const file = join(root, name);
    if (statSync(file).isFile()) assets.set(`/${name.replaceAll("\\", "/")}`, readFileSync(file));
  }
  return assets;
}

function matches(given: string | null | undefined, secret: string): boolean {
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startStudio(options: StudioOptions): Promise<Studio> {
  const { readOnly = false, encryptionKey, publicUrl } = options;
  const assets = loadAssets();
  const publicOrigin = publicUrl === undefined ? undefined : checkPublicUrl(publicUrl);
  const local = isRemoteUrl(options.database) ? undefined : new Local(options.database, { readOnly, encryptionKey });
  const db: Backend = local ? local.asBackend() : new Remote(options.database, { readOnly, encryptionKey });
  let port = 0;

  // Decided once: if every account is removed later, nobody gets in.
  let accounts: boolean;
  try {
    accounts = (await db.read(db.engine.users())).length > 0;
    if (publicOrigin && !accounts) throw new Error("--public-url needs at least one account. Add one with: cubbydb user add");
  } catch (error) {
    await db.close();
    throw error;
  }
  let oneTimeToken: string | undefined = accounts ? undefined : randomBytes(32).toString("base64url");
  /** By cookie value. `password` is the stored hash at sign-in, so changing it ends the session. */
  const sessions = new Map<string, { expires: number; user?: User }>();

  // Keys travel in the URL, so allow long ones.
  const server = createServer({ maxHeaderSize: 256 * 1024 }, (req, res) => {
    handle(req, res).catch((error: unknown) => sendError(res, error));
  });

  // Cookies are shared between ports, so the name keeps two Studios apart.
  const cookieName = () => (publicOrigin ? "__Host-cubby_session" : `cubby_session_${port}`);

  function startSession(res: ServerResponse, user?: User): void {
    for (const [token, { expires }] of sessions) if (expires < Date.now()) sessions.delete(token);
    const token = randomBytes(32).toString("base64url");
    sessions.set(token, { expires: Date.now() + SESSION_MS, ...(user && { user }) });
    res.setHeader("Set-Cookie", `${cookieName()}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${publicOrigin ? "; Secure" : ""}`);
  }

  /** Who is asking, or undefined. Looked up every time, so removing an account works at once. */
  async function findSession(token: string | undefined): Promise<{ user?: User } | undefined> {
    const session = token === undefined ? undefined : sessions.get(token);
    if (!session || session.expires < Date.now()) return undefined;
    if (!session.user) return {};
    const user = await db.read(db.engine.user(session.user.name));
    return user && user.password === session.user.password ? { user } : undefined;
  }

  // Password checks are slow on purpose. One at a time, they can neither be
  // guessed quickly nor used to exhaust the machine.
  let signIns: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const dummyHash = accounts ? await hashPassword(randomBytes(16).toString("hex")) : "";

  // So that one visitor can neither keep guessing nor fill the queue for everyone else.
  const attempts = new Map<string, { count: number; until: number }>();

  /** Counts an attempt until it turns out to be right. Returns a function that takes it back. */
  function countAttempt(address: string | undefined): () => void {
    if (address === undefined) return () => {};
    const now = Date.now();
    for (const [other, { until }] of attempts) if (until <= now) attempts.delete(other);
    let mine = attempts.get(address);
    if (!mine) attempts.set(address, (mine = { count: 0, until: now + ATTEMPTS_MS }));
    if (mine.count >= MAX_ATTEMPTS) {
      const minutes = Math.ceil((mine.until - now) / 60_000);
      throw new HttpError(429, "TOO_MANY", `Too many wrong passwords. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`);
    }
    mine.count++;
    return () => mine.count--;
  }

  async function signIn(body: Record<string, unknown>, address: string | undefined): Promise<User> {
    const { name, password } = body;
    if (typeof name !== "string" || typeof password !== "string" || password.length > 1000) {
      throw new HttpError(400, "BAD_REQUEST", "Enter a name and a password.");
    }
    if (waiting >= 20) throw new HttpError(429, "TOO_MANY", "Too many people are signing in. Try again in a moment.");
    const takeBack = countAttempt(address);
    waiting++;
    const attempt = signIns.then(async () => {
      const user = await db.read(db.engine.user(name));
      // Takes equally long for a name that does not exist.
      const right = await checkPassword(password, user?.password ?? dummyHash);
      if (user && right) {
        takeBack();
        return user;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
      throw new HttpError(401, "SIGN_IN", "The name or password is wrong.");
    });
    signIns = attempt.catch(() => {}).finally(() => waiting--);
    return attempt;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Cache-Control", "no-store");

    // A site using DNS rebinding reaches us with its own name in Host.
    const origins = publicOrigin ? [publicOrigin] : [`http://${HOST}:${port}`, `http://localhost:${port}`];
    const origin = origins.find((allowed) => new URL(allowed).host === req.headers.host);
    if (!origin) throw new HttpError(403, "BAD_HOST", `Open Studio at ${origins[0]}.`);
    if (!URL.canParse(req.url ?? "", origin)) throw new HttpError(400, "BAD_REQUEST", "Malformed URL.");
    const url = new URL(req.url!, origin);

    const token = req.headers.cookie
      ?.split("; ")
      .find((part) => part.startsWith(`${cookieName()}=`))
      ?.slice(cookieName().length + 1);

    if (url.pathname === "/open" && req.method === "GET" && !accounts) {
      if (!(await findSession(token))) {
        if (!oneTimeToken || !matches(url.searchParams.get("token"), oneTimeToken)) {
          throw new HttpError(401, "NO_SESSION", "This link was already used or is wrong. Restart Studio to get a new one.");
        }
        oneTimeToken = undefined;
        startSession(res);
      }
      res.writeHead(303, { Location: "/" }).end();
      return;
    }

    if (!url.pathname.startsWith("/api/")) {
      // The page itself holds no data, so it needs no session.
      if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "BAD_METHOD", "Method not allowed.");
      return sendAsset(res, url.pathname === "/" ? "/index.html" : url.pathname);
    }

    if (req.method !== "GET" && req.headers.origin !== origin) {
      throw new HttpError(403, "BAD_ORIGIN", "Changes are only accepted from Studio itself.");
    }
    if (url.pathname === "/api/session" && req.method === "POST" && accounts) {
      startSession(res, await signIn(await readBody(req, 16 * 1024), visitorAddress(req, publicOrigin !== undefined)));
      return sendJson(res, {});
    }

    const session = await findSession(token);
    if (!session) {
      if (accounts) throw new HttpError(401, "SIGN_IN", "Sign in to continue.");
      throw new HttpError(401, "NO_SESSION", "Open Studio with the link printed in your terminal.");
    }
    if (url.pathname === "/api/session" && req.method === "DELETE") {
      sessions.delete(token!);
      return sendJson(res, {});
    }
    const canWrite = !readOnly && session.user?.role !== "viewer";
    if (req.method !== "GET" && !canWrite) {
      throw new HttpError(403, "READ_ONLY", readOnly ? "Studio was started with --read-only." : "Your account can only view.");
    }

    if (req.method === "GET" && url.pathname === "/api/events") return sendEvents(res);
    if (req.method === "GET" && url.pathname === "/api/export") {
      const data = await db.snapshot(db.engine.export());
      res.setHeader("Content-Disposition", 'attachment; filename="cubbydb-export.json"');
      return sendJson(res, data);
    }
    if (req.method === "GET" && url.pathname === "/api/backup") {
      // The file also holds history and password hashes.
      if (!canWrite) throw new HttpError(403, "READ_ONLY", "Your account can only view.");
      return sendBackup(res);
    }
    if (req.method === "GET" && url.pathname === "/api/tables") {
      const tables = await db.read(db.engine.tables());
      return sendJson(res, { database: db.location, isFile: local !== undefined, readOnly: !canWrite, user: session.user?.name, tables });
    }

    const hasBody = req.method === "POST" || req.method === "PUT" || req.method === "PATCH";
    // The value is JSON inside a JSON string, which at worst doubles its size.
    const limit = url.pathname === "/api/import" ? MAX_IMPORT_BYTES : db.engine.options.maxValueBytes * 2 + 64 * 1024;
    const step = route(req.method ?? "", url, hasBody ? await readBody(req, limit) : {});
    sendJson(res, await (req.method === "GET" ? db.read(step) : db.write(step)));
  }

  async function sendBackup(res: ServerResponse): Promise<void> {
    if (!local) throw new HttpError(400, "BAD_REQUEST", "Only a local file can be backed up here. Use your database server's own backups, or export JSON.");
    const dir = mkdtempSync(join(tmpdir(), "cubbydb-"));
    try {
      const copy = join(dir, "backup.sqlite");
      await local.backup(copy);
      const name = basename(local.path).replace(/[^\w.-]/g, "_");
      res.writeHead(200, {
        "Content-Type": "application/vnd.sqlite3",
        "Content-Length": statSync(copy).size,
        "Content-Disposition": `attachment; filename="backup-${name}"`,
      });
      await pipeline(createReadStream(copy), res);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // Live updates. Every write moves the version, in all three databases.
  const listeners = new Set<ServerResponse>();
  let timer: NodeJS.Timeout | undefined;

  function sendEvents(res: ServerResponse): void {
    res.writeHead(200, { "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" });
    res.write(": connected\n\n");
    listeners.add(res);
    res.on("close", () => {
      listeners.delete(res);
      if (listeners.size === 0) {
        clearTimeout(timer);
        timer = undefined;
      }
    });
    if (!timer) watch(undefined, Date.now());
  }

  function watch(seen: number | undefined, lastSent: number): void {
    timer = setTimeout(async () => {
      // A database that is busy or briefly offline is simply asked again.
      const version = await db.read(db.engine.version()).catch(() => seen);
      const changed = version !== seen && seen !== undefined;
      // Proxies close connections that stay silent.
      const quiet = Date.now() - lastSent > 25_000;
      if (changed || quiet) for (const res of listeners) res.write(changed ? `data: ${version}\n\n` : ":\n\n");
      if (listeners.size > 0) watch(version, changed || quiet ? Date.now() : lastSent);
    }, seen === undefined ? 0 : local ? 500 : 2000);
  }

  function sendAsset(res: ServerResponse, path: string): void {
    let content: Buffer | string | undefined = assets.get(path);
    if (!content) throw new HttpError(404, "NOT_FOUND", "Not found.");
    // CodeMirror adds its styles at runtime, which the policy only allows with a nonce.
    // Its error markers are data: images.
    const nonce = randomBytes(16).toString("base64");
    if (path === "/index.html") content = content.toString().replace("__CSP_NONCE__", nonce);
    res.writeHead(200, {
      "Content-Type": MIME[extname(path)] ?? "application/octet-stream",
      "Content-Security-Policy":
        `default-src 'none'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; img-src 'self' data:; font-src 'self'; connect-src 'self'; ` +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(content);
  }

  async function readBody(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
    if (!req.headers["content-type"]?.startsWith("application/json")) {
      throw new HttpError(415, "BAD_REQUEST", "Send application/json.");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limit) throw new HttpError(413, "VALUE_TOO_LARGE", "This is too large to save.");
      chunks.push(chunk);
    }
    try {
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
      if (typeof body === "object" && body !== null) return body as Record<string, unknown>;
    } catch {}
    throw new HttpError(400, "BAD_REQUEST", "The request body must be a JSON object.");
  }

  /** Runs as one step, so its checks and its write cannot be separated by another writer. */
  function* route(method: string, url: URL, body: Record<string, unknown>): Step<object> {
    const { engine } = db;
    let parts: string[];
    try {
      parts = url.pathname.split("/").slice(2).map(decodeURIComponent);
    } catch {
      throw new HttpError(400, "BAD_REQUEST", "Malformed URL.");
    }
    const [root, table = "", entries, key, history] = parts;
    const query = url.searchParams;

    if (root === "import" && parts.length === 1 && method === "POST") {
      const { json, existing, preview } = body;
      if ((existing !== "replace" && existing !== "skip") || typeof preview !== "boolean") {
        throw new HttpError(400, "BAD_REQUEST", 'Send existing ("replace" or "skip") and preview (true or false).');
      }
      return yield* engine.import(parseValue(json) as never, { existing, preview });
    }

    if (root !== "tables") throw new HttpError(404, "NOT_FOUND", "No such API route.");

    if (parts.length === 1 && method === "POST") {
      const { name } = body;
      checkName(name, "Table name");
      yield* assertFree(name);
      yield* engine.createTable(name);
      return { name };
    }

    if (parts.length === 2 && method === "PATCH") {
      const { name } = body;
      checkName(name, "Table name");
      yield* assertTable(table);
      if (name === table) return { name };
      yield* assertFree(name);
      yield* engine.renameTable(table, name);
      return { name };
    }

    if (parts.length === 2 && method === "DELETE") {
      yield* assertTable(table);
      yield* engine.dropTable(table);
      return {};
    }

    if (entries === "entries" && parts.length === 3 && method === "GET") {
      yield* assertTable(table);
      const limit = Number(query.get("limit") ?? PAGE_SIZE);
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new HttpError(400, "BAD_REQUEST", "limit must be 1 to 1000.");
      const q = query.get("q") ?? "";
      if (q.length > 1000) throw new HttpError(400, "BAD_REQUEST", "The search text is too long.");
      const where = query.get("where");
      const cursor = query.get("cursor");
      return yield* engine.search(table, {
        q,
        inValues: query.get("inValues") === "true",
        limit,
        ...(where !== null && { where: parseValue(where) as Where }),
        ...(cursor !== null && { cursor }),
      });
    }

    if (entries === "entries" && parts.length === 5 && history === "history") {
      checkName(key, "Key");
      if (method === "GET") return { versions: yield* engine.history(table, key) };
      if (method === "POST") {
        const { version, expectedVersion } = body;
        if (!Number.isInteger(version)) throw new HttpError(400, "BAD_REQUEST", "version is required.");
        yield* assertVersion(table, key, checkExpected(expectedVersion));
        if (!(yield* engine.restore(table, key, version as number))) {
          throw new HttpError(404, "NOT_FOUND", "That version is no longer kept.");
        }
        return toEntry((yield* engine.read(table, key))!);
      }
    }

    if (entries === "entries" && parts.length === 4) {
      checkName(key, "Key");
      if (method === "GET") {
        const row = yield* engine.read(table, key);
        if (!row) throw new HttpError(404, "NOT_FOUND", `"${key}" does not exist.`);
        return toEntry(row);
      }
      if (method === "PUT") {
        const { json, expectedVersion, expiresAt } = body;
        if (expiresAt !== undefined && expiresAt !== null && !(Number.isSafeInteger(expiresAt) && (expiresAt as number) > Date.now())) {
          throw new HttpError(400, "INVALID_VALUE", "The expiry must be in the future.");
        }
        const value = encode(parseValue(json), key, engine.options.maxValueBytes);
        yield* assertTable(table);
        const row = yield* assertVersion(table, key, checkExpected(expectedVersion));
        const keep = expiresAt === undefined ? (row?.expiresAt ?? null) : (expiresAt as number | null);
        yield* engine.write([{ tbl: table, key, value, expiresAt: keep }]);
        return toEntry((yield* engine.read(table, key))!);
      }
      if (method === "DELETE") {
        const version = query.get("expectedVersion");
        if (!version || !/^\d+$/.test(version)) throw new HttpError(400, "BAD_REQUEST", "expectedVersion is required.");
        yield* assertVersion(table, key, Number(version));
        yield* engine.write([{ tbl: table, key, value: null, expiresAt: null }]);
        return {};
      }
    }

    throw new HttpError(404, "NOT_FOUND", "No such API route.");
  }

  function* assertTable(name: string): Step<void> {
    if (!(yield* db.engine.hasTable(name))) throw new HttpError(404, "NOT_FOUND", `Table "${name}" does not exist.`);
  }

  function* assertFree(name: string): Step<void> {
    if (yield* db.engine.hasTable(name)) throw new HttpError(409, "TABLE_EXISTS", `A table named "${name}" already exists.`);
  }

  function* assertVersion(table: string, key: string, expected: number | null): Step<Row | undefined> {
    const row = yield* db.engine.read(table, key);
    if ((row?.version ?? null) !== expected) {
      throw new HttpError(409, "CONFLICT", `"${key}" changed since you opened it.`, { current: row ? toEntry(row) : null });
    }
    return row;
  }

  try {
    port = await listen(server, options.port);
  } catch (error) {
    await db.close();
    throw error;
  }

  return {
    link: accounts ? (publicOrigin ?? `http://${HOST}:${port}`) : `http://${HOST}:${port}/open?token=${oneTimeToken}`,
    accounts,
    port,
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
      clearTimeout(timer);
      await db.close();
    },
  };
}

function toEntry({ key, value, version, createdAt, updatedAt, expiresAt }: Row) {
  return { key, value: JSON.parse(value) as unknown, version, createdAt, updatedAt, expiresAt };
}

/**
 * Who a request comes from. Behind a proxy that is the last address in X-Forwarded-For,
 * the one the proxy added; the visitor can make up those before it. Undefined if the proxy
 * sends none, because counting everyone as one visitor would lock them all out together.
 */
function visitorAddress(req: IncomingMessage, proxied: boolean): string | undefined {
  const forwarded = [req.headers["x-forwarded-for"]].flat().join(",").split(",").at(-1)!.trim();
  const address = (proxied ? forwarded : (req.socket.remoteAddress ?? "")).replace(/^::ffff:(?=\d+\.)/i, "");
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return undefined;
  // One visitor usually has a whole /64 of IPv6 addresses.
  const [head = "", tail] = address.toLowerCase().split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const groups = tail === undefined ? start : [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":");
}

/** null means "I am creating this", so a missing field must not pass for it. */
function checkExpected(version: unknown): number | null {
  if (version === null || Number.isInteger(version)) return version as number | null;
  throw new HttpError(400, "BAD_REQUEST", "expectedVersion must be a version number, or null for a new entry.");
}

/** Studio itself never listens on the network, and passwords must not cross it unencrypted. */
function checkPublicUrl(text: string): string {
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (url?.protocol !== "https:" || url.pathname !== "/" || url.search || url.username) {
    throw new Error("--public-url must look like https://studio.example.com, without a path.");
  }
  return url.origin;
}

function sendJson(res: ServerResponse, data: unknown): void {
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(data));
}

function parseValue(json: unknown): unknown {
  if (typeof json !== "string") throw new HttpError(400, "BAD_REQUEST", "json must be a string of JSON text.");
  let parsed;
  try {
    parsed = parseExact(json);
  } catch (error) {
    throw new HttpError(400, "INVALID_VALUE", `Invalid JSON: ${(error as Error).message}`);
  }
  if (parsed.rounded) throw new HttpError(400, "INVALID_VALUE", roundedMessage(parsed.rounded));
  return parsed.value;
}

function sendError(res: ServerResponse, error: unknown): void {
  if (res.headersSent) return void res.destroy();
  let status = 500;
  let code = "INTERNAL";
  let message = "Studio hit an unexpected error. See the terminal.";
  let extra = {};
  if (error instanceof HttpError) ({ status, code, message, extra } = error);
  else if (error instanceof CubbyError) {
    status = STATUS[error.code] ?? 500;
    ({ code, message } = error);
  } else console.error(error);
  // The request body may be unread, so do not reuse the connection.
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", Connection: "close" });
  res.end(JSON.stringify({ error: { code, message }, ...extra }));
}

function listen(server: Server, port: number | undefined): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("listening", () => resolve((server.address() as AddressInfo).port));
    server.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE" && port === undefined) server.listen(0, HOST);
      else reject(error);
    });
    server.listen(port ?? DEFAULT_PORT, HOST);
  });
}
