import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Backend } from "./backend.js";
import { Engine, type EngineOptions } from "./engine.js";
import { CubbyError } from "./errors.js";
import { migrations, SCHEMA_VERSION } from "./schema.js";
import { BUSY_TIMEOUT_MS, busyError, Sqlite } from "./sqlite.js";
import { runSync, type Query, type Result, type Step } from "./steps.js";

/** The SQLite file. */
export class Local {
  readonly path: string;
  readonly engine: Engine;
  #db: Sqlite;
  #closed = false;
  #inTransaction = false;
  /** Settles when every call that waits for its turn is done. */
  #waiting: Promise<void> | undefined;
  /** The first database error inside the running transaction. */
  #failure: unknown;

  constructor(path: string, options: Partial<EngineOptions> & { readOnly?: boolean } = {}) {
    const { readOnly = false } = options;
    if (typeof path !== "string" || path === "") throw new CubbyError("INVALID_PATH", "The database path must be a non-empty string.");
    this.engine = new Engine("sqlite", options);
    this.path = path === ":memory:" ? path : resolve(path);
    if (!readOnly && path !== ":memory:") {
      try {
        mkdirSync(dirname(this.path), { recursive: true });
      } catch (cause) {
        throw new CubbyError("DATABASE_ERROR", `Cannot create the folder for ${this.path}: ${(cause as Error).message}`, { cause });
      }
    }
    this.#db = new Sqlite(this.path, readOnly);
    try {
      this.#open(readOnly);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  #open(readOnly: boolean): void {
    this.#db.exec("PRAGMA foreign_keys = ON");
    // Look before writing: this may be some other program's database.
    const version = this.#schemaVersion();
    if (readOnly || (version === SCHEMA_VERSION && !this.engine.hasSettings)) {
      if (version < SCHEMA_VERSION) {
        const problem = version === 0 ? "is empty" : "was made by an older CubbyDB";
        throw new CubbyError("DATABASE_ERROR", `${this.path} ${problem}, so it cannot be opened read-only. Open it once without read-only first.`);
      }
      this.read(this.engine.unlock(false));
      return;
    }
    this.#db.exec("PRAGMA journal_mode = WAL");
    this.#transaction(() => {
      // Asked again: another process may have upgraded it while we waited for the lock.
      const from = this.#schemaVersion();
      if (from < SCHEMA_VERSION) {
        for (const statement of migrations("sqlite", from)) this.#db.exec(statement);
        this.#db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      }
      this.read(this.engine.unlock(true));
    });
  }

  #schemaVersion(): number {
    // One statement, so all three answers come from the same snapshot.
    const { rows } = this.#db.execute({
      sql: `SELECT (SELECT user_version FROM pragma_user_version) AS version,
                   count(*) AS objects,
                   count(*) FILTER (WHERE name = 'cubby_counter') AS ours
            FROM sqlite_master`,
      params: [],
    });
    const { version, objects, ours } = rows[0] as { version: number; objects: number; ours: number };
    if (objects > 0 && !ours) {
      throw new CubbyError("DATABASE_ERROR", `${this.path} is a SQLite file that CubbyDB did not create. Choose another path.`);
    }
    if (version > SCHEMA_VERSION) {
      throw new CubbyError("NEWER_SCHEMA", `${this.path} was written by a newer CubbyDB. Run: npm i cubbydb@latest`);
    }
    return version;
  }

  get inTransaction(): boolean {
    return this.#inTransaction;
  }

  assertOpen(): void {
    if (this.#closed) throw new CubbyError("CLOSED", "This database is closed. Create a new CubbyDB to use it again.");
  }

  #execute = (query: Query): Result => {
    // SQLite rolls back by itself after errors such as a full disk. Going on
    // would save half a transaction if the caller had swallowed that error.
    if (this.#failure) throw this.#failure;
    try {
      return this.#db.execute(query);
    } catch (error) {
      if (this.#inTransaction) this.#failure = error;
      throw error;
    }
  };

  read<T>(step: Step<T>): T {
    this.assertOpen();
    return runSync(step, this.#execute);
  }

  /** IMMEDIATE takes the write lock before reading, so no other process can change a value between our read and our write. */
  #transaction<T>(fn: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    return this.#finish(fn);
  }

  /** Runs the rest of a transaction that has begun. */
  #finish<T>(fn: () => T): T {
    this.#inTransaction = true;
    this.#failure = undefined;
    try {
      const result = fn();
      if (this.#failure) throw this.#failure;
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    } finally {
      this.#inTransaction = false;
      this.#failure = undefined;
    }
  }

  /**
   * Runs `fn` at once, or after the calls that are already waiting, so that calls keep their order.
   * With `begin`, it runs in a transaction. If another process holds the lock, this waits
   * up to 5 seconds for it without blocking the program.
   */
  async #inTurn<T>(fn: () => T, begin?: "BEGIN IMMEDIATE" | "BEGIN"): Promise<T> {
    this.assertOpen();
    if (!this.#waiting) {
      if (!begin) return fn();
      if (this.#db.tryExec(begin)) return this.#finish(fn);
    }
    const turn = (this.#waiting ?? Promise.resolve()).then(async () => {
      this.assertOpen();
      if (!begin) return fn();
      const deadline = Date.now() + BUSY_TIMEOUT_MS;
      while (!this.#db.tryExec(begin)) {
        if (Date.now() >= deadline) throw busyError();
        await sleep(1);
        this.assertOpen();
      }
      return this.#finish(fn);
    });
    const settled: Promise<void> = turn.then(() => {}, () => {}).then(() => {
      if (this.#waiting === settled) this.#waiting = undefined;
    });
    this.#waiting = settled;
    return turn;
  }

  /** Runs `fn` in a write transaction. */
  async write<T>(fn: () => T): Promise<T> {
    return this.#inTurn(() => {
      this.read(this.engine.begin());
      return fn();
    }, "BEGIN IMMEDIATE");
  }

  /** Copies the database as it is now into a new file. Other processes can keep writing. */
  async backup(target: string): Promise<void> {
    await this.#inTurn(() => this.#db.execute({ sql: "VACUUM INTO ?", params: [resolve(target)] }));
  }

  close(): void {
    if (this.#closed) return;
    this.#db.close();
    this.#closed = true;
  }

  /** Each step is synchronous, so concurrent calls can never interleave. */
  asBackend(): Backend {
    const outside = () => {
      this.assertOpen();
      if (this.#inTransaction) {
        throw new CubbyError("TYPE_MISMATCH", "Inside transaction(), use the tx argument instead of the database.");
      }
    };
    return {
      engine: this.engine,
      location: this.path,
      read: async (step) => {
        outside();
        return this.#inTurn(() => this.read(step));
      },
      write: async (step) => {
        outside();
        return this.write(() => this.read(step));
      },
      snapshot: async (step) => {
        outside();
        return this.#inTurn(() => this.read(step), "BEGIN");
      },
      close: async () => {
        if (this.#closed) return;
        outside();
        await this.#inTurn(() => this.close());
      },
    };
  }
}
