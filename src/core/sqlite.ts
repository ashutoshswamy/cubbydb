// The only file that talks to node:sqlite. If Node's API changes, change it here.
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { CubbyError } from "./errors.js";
import type { Query, Result } from "./steps.js";

const BUSY_TIMEOUT_MS = 5000;
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;

function loadSqlite() {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  // getBuiltinModule, not import: a static import would crash on old Node
  // versions before this message could be shown.
  const sqlite = process.getBuiltinModule?.("node:sqlite");
  if (!sqlite || major < 22 || (major === 22 && minor < 16)) {
    throw new CubbyError(
      "UNSUPPORTED_NODE",
      `CubbyDB needs Node.js 22.16 or newer, but this is ${process.versions.node}. Upgrade at https://nodejs.org.`,
    );
  }
  return sqlite;
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));

export class Sqlite {
  #db: DatabaseSync;
  #statements = new Map<string, StatementSync>();

  constructor(path: string, readOnly: boolean) {
    const { DatabaseSync } = loadSqlite();
    this.#db = this.#call(() => new DatabaseSync(path, { readOnly }));
  }

  exec(sql: string): void {
    this.#call(() => this.#db.exec(sql));
  }

  execute({ sql, params }: Query): Result {
    return this.#call(() => {
      const statement = this.#prepare(sql);
      if (sql.startsWith("SELECT")) return { rows: statement.all(...params), changes: 0 };
      return { rows: [], changes: Number(statement.run(...params).changes) };
    });
  }

  get isTransaction(): boolean {
    return this.#db.isTransaction;
  }

  close(): void {
    this.#statements.clear();
    this.#db.close();
  }

  #prepare(sql: string): StatementSync {
    let statement = this.#statements.get(sql);
    if (!statement) {
      // Bulk statements differ by row count, so do not let them pile up.
      if (this.#statements.size >= 500) this.#statements.clear();
      this.#statements.set(sql, (statement = this.#db.prepare(sql)));
    }
    return statement;
  }

  /**
   * Runs one SQLite call, waiting up to 5 seconds for another process's lock.
   *
   * SQLite's own busy_timeout backs off to 100 ms between tries, so a process
   * writing in a tight loop can starve another one past the timeout. It is also
   * skipped when switching to WAL. Polling every millisecond avoids both.
   */
  #call<T>(fn: () => T): T {
    const deadline = Date.now() + BUSY_TIMEOUT_MS;
    for (;;) {
      try {
        return fn();
      } catch (error) {
        const { code, errcode, message } = error as { code?: string; errcode?: number; message: string };
        if (code !== "ERR_SQLITE_ERROR") throw error;
        // Deno leaves out the number for some calls.
        const primary = errcode === undefined ? (message === "database is locked" ? SQLITE_BUSY : 0) : errcode & 0xff;
        if (primary !== SQLITE_BUSY && primary !== SQLITE_LOCKED) {
          throw new CubbyError("DATABASE_ERROR", `SQLite failed: ${message}`, { cause: error });
        }
        if (Date.now() >= deadline) {
          throw new CubbyError(
            "DATABASE_BUSY",
            "Another process kept the database locked for 5 seconds. Try again, or close the program holding it.",
            { cause: error },
          );
        }
        Atomics.wait(sleeper, 0, 0, 1);
      }
    }
  }
}
