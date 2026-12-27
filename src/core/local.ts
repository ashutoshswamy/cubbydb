import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Backend } from "./backend.js";
import { Engine, type EngineOptions } from "./engine.js";
import { CubbyError } from "./errors.js";
import { migrations, SCHEMA_VERSION } from "./schema.js";
import { Sqlite } from "./sqlite.js";
import { runSync, type Query, type Result, type Step } from "./steps.js";

/** The SQLite file. */
export class Local {
  readonly path: string;
  readonly engine: Engine;
  #db: Sqlite;
  #closed = false;
  #inTransaction = false;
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
    this.transaction(() => {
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

  /** Joins the running transaction, or runs in one of its own. */
  write<T>(step: Step<T>): T {
    if (this.#inTransaction) return this.read(step);
    return this.transaction(() => {
      this.read(this.engine.begin());
      return this.read(step);
    });
  }

  /** IMMEDIATE takes the write lock before reading, so no other process can change a value between our read and our write. */
  transaction<T>(fn: () => T, begin: "BEGIN IMMEDIATE" | "BEGIN" = "BEGIN IMMEDIATE"): T {
    this.assertOpen();
    this.#db.exec(begin);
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

  /** Copies the database as it is now into a new file. Other processes can keep writing. */
  backup(target: string): void {
    this.assertOpen();
    this.#db.execute({ sql: "VACUUM INTO ?", params: [resolve(target)] });
  }

  close(): void {
    if (this.#closed) return;
    this.#db.close();
    this.#closed = true;
  }

  /** The work is synchronous, so concurrent calls can never interleave. */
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
        return this.read(step);
      },
      write: async (step) => {
        outside();
        return this.write(step);
      },
      snapshot: async (step) => {
        outside();
        return this.transaction(() => this.read(step), "BEGIN");
      },
      close: async () => {
        if (this.#inTransaction) outside();
        this.close();
      },
    };
  }
}
