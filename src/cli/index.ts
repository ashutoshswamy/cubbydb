#!/usr/bin/env node
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import type { Backend } from "../core/backend.js";
import { hashPassword } from "../core/crypto.js";
import type { ExportData } from "../core/engine.js";
import { Local } from "../core/local.js";
import { checkName } from "../core/path.js";
import { readQuickDb } from "../core/quickdb.js";
import { isRemoteUrl, Remote } from "../core/remote.js";
import { sync } from "../core/sync.js";
import { startStudio } from "../server/index.js";
import { parseExact, roundedMessage } from "../server/json.js";

const HELP = `Usage: cubbydb <command>

A <db> is a CubbyDB file, or a postgres:// or mysql:// URL.

  studio [db]               Open a database in your browser (default: ./cubby.sqlite)
      --read-only           Look, but do not allow changes
      --port <number>       Port to listen on (default: 5111, or any free port)
      --no-open             Print the link without opening a browser
      --public-url <url>    Allow use through a reverse proxy at this https:// address

  backup <file> <new file>  Copy a database, even while it is in use
  export <db> [file]        Write everything as JSON to a file, or to the screen
  import <db> <file>        Add data from a JSON export or a quick.db file
      --skip-existing       Keep the current value of keys that already exist
      --dry-run             Only count what would change
  sync <file> <url>         Exchange changes between a local file and a server

  user add <db> <name>      Add a Studio account, or change its password or role
      --role <role>         viewer or editor (default: editor)
  user remove <db> <name>   Remove a Studio account
  user list <db>            List Studio accounts

  --version, --help

Environment:
  CUBBYDB_KEY         Encryption key of the database
  CUBBYDB_REMOTE_KEY  Encryption key of the server, for sync
  CUBBYDB_PASSWORD    Password for user add, instead of asking for it`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        port: { type: "string" },
        "read-only": { type: "boolean" },
        "no-open": { type: "boolean" },
        "public-url": { type: "string" },
        "skip-existing": { type: "boolean" },
        "dry-run": { type: "boolean" },
        role: { type: "string" },
        version: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    fail(`${(error as Error).message}\n\n${HELP}`);
  }
}

const { values, positionals } = readArgs();
const encryptionKey = process.env.CUBBYDB_KEY;

function assertExists(file: string): void {
  if (!existsSync(file)) fail(`No file at ${resolve(file)}. Check the path, or run your app once to create the database.`);
}

/** Opens a database for one command and closes it afterwards. */
async function withDatabase<T>(db: string, use: (backend: Backend) => Promise<T>, key = encryptionKey): Promise<T> {
  const backend = isRemoteUrl(db) ? new Remote(db, { encryptionKey: key }) : new Local(db, { encryptionKey: key }).asBackend();
  try {
    return await use(backend);
  } finally {
    await backend.close();
  }
}

function openBrowser(link: string): void {
  const [command, ...args] =
    process.platform === "darwin" ? ["open", link]
    : process.platform === "win32" ? ["cmd", "/c", "start", "", link]
    : ["xdg-open", link];
  // The link is printed too, so a machine without a browser is fine.
  spawn(command!, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

async function studio(db = "cubby.sqlite"): Promise<void> {
  const port = values.port === undefined ? undefined : Number(values.port);
  if (port !== undefined && !(Number.isInteger(port) && port >= 1 && port <= 65535)) fail("--port must be a number from 1 to 65535.");
  if (!isRemoteUrl(db)) assertExists(db);
  const readOnly = values["read-only"] ?? false;
  const running = await startStudio({ database: db, encryptionKey, port, readOnly, publicUrl: values["public-url"] }).catch((error: NodeJS.ErrnoException) =>
    fail(error.code === "EADDRINUSE" ? `Port ${port} is already in use. Choose another with --port.` : error.message),
  );
  const how = running.accounts ? "Sign in with a CubbyDB account." : "The link works once.";
  const proxy = values["public-url"] ? `\nPoint your proxy at http://127.0.0.1:${running.port}` : "";
  console.log(`CubbyDB Studio is running${readOnly ? " (read-only)" : ""}\n\n  ${running.link}\n${proxy}\n${how} Press Ctrl+C to stop.`);
  if (!values["no-open"] && !values["public-url"]) openBrowser(running.link);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void running.close().then(() => process.exit(0)));
  }
}

function readImport(file: string): ExportData {
  assertExists(file);
  const start = Buffer.alloc(15);
  const fd = openSync(file, "r");
  readSync(fd, start, 0, 15, 0);
  closeSync(fd);
  if (start.toString() === "SQLite format 3") return readQuickDb(file);
  const { value, rounded } = parseExact(readFileSync(file, "utf8"));
  if (rounded) fail(roundedMessage(rounded));
  return value as ExportData;
}

async function askPassword(): Promise<string> {
  if (process.env.CUBBYDB_PASSWORD) return process.env.CUBBYDB_PASSWORD;
  if (!process.stdin.isTTY) fail("Set CUBBYDB_PASSWORD, or run this in a terminal to type the password.");
  // Readline echoes through its output, so a silent one hides the password.
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const input = createInterface({ input: process.stdin, output: silent, terminal: true });
  process.stdout.write("Password: ");
  const password = await input.question("");
  process.stdout.write("\nAgain: ");
  const again = await input.question("");
  process.stdout.write("\n");
  input.close();
  if (password !== again) fail("The passwords do not match.");
  return password;
}

async function user(action: string | undefined, db: string | undefined, name: string | undefined): Promise<void> {
  if (!db || (action !== "list" && !name) || !["add", "remove", "list"].includes(action ?? "")) fail(HELP);
  if (!isRemoteUrl(db)) assertExists(db);
  if (action === "list") {
    const users = await withDatabase(db, (backend) => backend.read(backend.engine.users()));
    console.log(users.map((u) => `${u.name}\t${u.role}`).join("\n") || "No accounts.");
  } else if (action === "remove") {
    if (!(await withDatabase(db, (backend) => backend.write(backend.engine.removeUser(name!))))) fail(`No account named "${name}".`);
    console.log(`Removed ${name}.`);
  } else {
    const role = values.role ?? "editor";
    if (role !== "viewer" && role !== "editor") fail("--role must be viewer or editor.");
    checkName(name, "Key");
    const password = await askPassword();
    if (password.length < 10) fail("The password needs at least 10 characters.");
    const hash = await hashPassword(password);
    await withDatabase(db, (backend) => backend.write(backend.engine.saveUser({ name, role, password: hash })));
    console.log(`Saved ${name} (${role}). Restart Studio if it was running without accounts.`);
  }
}

async function main(): Promise<void> {
  const [command, a, b, c, ...extra] = positionals;
  if (values.version) return console.log(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version);
  if (values.help || !command) return console.log(HELP);
  if (extra.length > 0) fail(HELP);

  if (command === "studio" && !b) return studio(a);
  if (command === "user") return user(a, b, c);
  if (command === "backup" && a && b && !c) {
    if (isRemoteUrl(a)) fail("Only a local file can be backed up. Use your database server's own backups, or export JSON.");
    assertExists(a);
    const db = new Local(a, { encryptionKey });
    try {
      db.backup(b);
    } finally {
      db.close();
    }
    return console.log(`Saved ${resolve(b)}`);
  }
  if (command === "export" && a && !c) {
    if (!isRemoteUrl(a)) assertExists(a);
    const data = await withDatabase(a, (backend) => backend.snapshot(backend.engine.export()));
    if (!b) return void process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    // "wx" refuses to overwrite.
    writeFileSync(b, JSON.stringify(data, null, 2), { flag: "wx", mode: 0o600 });
    return console.log(`Saved ${resolve(b)}`);
  }
  if (command === "import" && a && b && !c) {
    const data = readImport(b);
    const preview = values["dry-run"] ?? false;
    const existing = values["skip-existing"] ? "skip" : "replace";
    const r = await withDatabase(a, (backend) => backend.write(backend.engine.import(data, { preview, existing })));
    return console.log(`${preview ? "Would import" : "Imported"}: ${r.added} added, ${r.replaced} replaced, ${r.skipped} skipped, ${r.unchanged} unchanged.`);
  }
  if (command === "sync" && a && b && !c) {
    if (isRemoteUrl(a) || !isRemoteUrl(b)) fail("Usage: cubbydb sync <file> <url>");
    const { pushed, pulled } = await withDatabase(a, (local) =>
      withDatabase(b, (remote) => sync(local, remote), process.env.CUBBYDB_REMOTE_KEY),
    );
    return console.log(`Sent ${pushed}, received ${pulled}.`);
  }
  fail(HELP);
}

main().catch((error: Error) => fail(error.message));
