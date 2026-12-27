import type { Backend } from "./backend.js";
import { Engine, type EngineOptions } from "./engine.js";
import { CubbyError } from "./errors.js";
import { connectMysql } from "./mysql.js";
import { connectPostgres } from "./postgres.js";
import { migrations, SCHEMA_VERSION } from "./schema.js";
import { runAsync, select, type Query, type Result, type Step } from "./steps.js";

type Execute = (query: Query) => Promise<Result>;

/** What a database server's client must provide. */
export interface Driver {
  dialect: "postgres" | "mysql";
  /** Runs one query on any free connection. */
  execute: Execute;
  /** Runs `fn` on one connection, in a transaction. */
  transaction<T>(kind: "write" | "snapshot", fn: (execute: Execute) => Promise<T>): Promise<T>;
  /** Like a write transaction, but only one process at a time may be in here. */
  setup(fn: (execute: Execute) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

export interface RemoteOptions extends Partial<EngineOptions> {
  readOnly?: boolean;
  /** Connections kept open. */
  connections?: number;
}

export function isRemoteUrl(text: string): boolean {
  return /^(postgres|postgresql|mysql):\/\//.test(text);
}

/** A Postgres or MySQL database. Connects on first use, so creating one is free. */
export class Remote implements Backend {
  readonly engine: Engine;
  readonly location: string;
  #driver: Driver;
  #readOnly: boolean;
  #ready: Promise<void> | undefined;
  #closed = false;

  constructor(url: string, { readOnly = false, connections = 5, ...options }: RemoteOptions = {}) {
    if (typeof url !== "string" || !isRemoteUrl(url) || !URL.canParse(url)) {
      throw new CubbyError("INVALID_PATH", "The database URL must start with postgres:// or mysql://.");
    }
    const { protocol, host, pathname } = new URL(url);
    this.location = `${protocol}//${host}${pathname}`;
    this.#driver = protocol === "mysql:" ? connectMysql(url, connections) : connectPostgres(url, connections);
    this.#readOnly = readOnly;
    this.engine = new Engine(this.#driver.dialect, options);
  }

  async #open(): Promise<void> {
    if (this.#closed) throw new CubbyError("CLOSED", "This database is closed. Create a new RemoteDB to use it again.");
    this.#ready ??= this.#prepare().catch((error: unknown) => {
      // Try again next time: the server may only have been down for a moment.
      this.#ready = undefined;
      throw error;
    });
    return this.#ready;
  }

  async #prepare(): Promise<void> {
    const { execute, dialect } = this.#driver;
    const version = await runAsync(schemaVersion(dialect), execute);
    if (version > SCHEMA_VERSION) {
      throw new CubbyError("NEWER_SCHEMA", `${this.location} was written by a newer CubbyDB. Run: npm i cubbydb@latest`);
    }
    if (this.#readOnly) {
      if (version < SCHEMA_VERSION) throw new CubbyError("DATABASE_ERROR", `${this.location} is empty or was made by an older CubbyDB, so it cannot be opened read-only. Open it once without read-only first.`);
      return runAsync(this.engine.unlock(false), execute);
    }
    if (version === SCHEMA_VERSION && !this.engine.hasSettings) return runAsync(this.engine.unlock(false), execute);
    await this.#driver.setup(async (inside) => {
      const from = await runAsync(schemaVersion(dialect), inside);
      if (from < SCHEMA_VERSION) {
        for (const sql of migrations(dialect, from)) await inside({ sql, params: [] });
        // Last, because MySQL cannot undo the statements above if one fails.
        await runAsync(this.engine.setMeta("schema", String(SCHEMA_VERSION)), inside);
      }
      await runAsync(this.engine.unlock(true), inside);
    });
  }

  async read<T>(step: Step<T>): Promise<T> {
    await this.#open();
    return runAsync(step, this.#driver.execute);
  }

  async write<T>(step: Step<T>): Promise<T> {
    return this.transaction((execute) => runAsync(step, execute));
  }

  async snapshot<T>(step: Step<T>): Promise<T> {
    await this.#open();
    return this.#driver.transaction("snapshot", (execute) => runAsync(step, execute));
  }

  async transaction<T>(fn: (execute: Execute) => Promise<T>): Promise<T> {
    await this.#open();
    return this.#driver.transaction("write", async (execute) => {
      // MySQL drops the whole transaction after some errors but lets the next
      // statement through. Stop there, even if the caller swallowed the error.
      let failure: unknown;
      const guarded: Execute = async (query) => {
        if (failure) throw failure;
        try {
          return await execute(query);
        } catch (error) {
          failure = error;
          throw error;
        }
      };
      await runAsync(this.engine.begin(), guarded);
      const result = await fn(guarded);
      if (failure) throw failure;
      return result;
    });
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#ready?.catch(() => {});
    await this.#driver.close();
  }
}

function* schemaVersion(dialect: "postgres" | "mysql"): Step<number> {
  const schema = dialect === "mysql" ? "DATABASE()" : "current_schema()";
  const [found] = yield* select<{ n: number }>(
    `SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = ${schema} AND table_name = 'cubby_meta'`,
  );
  if (!found!.n) return 0;
  const [row] = yield* select<{ value: string }>("SELECT value FROM cubby_meta WHERE name = 'schema'");
  return Number(row?.value ?? 0);
}

/** Turns a driver's error into ours. */
export function databaseError(error: unknown, busyCodes: unknown[]): CubbyError {
  const { code, message } = error as { code?: unknown; message: string };
  if (error instanceof CubbyError) return error;
  if (busyCodes.includes(code)) {
    return new CubbyError("DATABASE_BUSY", "Another connection kept the database locked for 5 seconds. Try again.", { cause: error });
  }
  // Failed connections can arrive with only a code.
  return new CubbyError("DATABASE_ERROR", `The database failed: ${message || String(code)}`, { cause: error });
}

export async function loadDriver<T>(name: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (cause) {
    throw new CubbyError("DATABASE_ERROR", `This database needs the "${name}" package. Run: npm i ${name}`, { cause });
  }
}
