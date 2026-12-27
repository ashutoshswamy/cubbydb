import type { Backend } from "./backend.js";
import type { Engine, ExportData, HistoryItem, ImportOptions, ImportResult, ListOptions, SetOptions } from "./engine.js";
import { CubbyError } from "./errors.js";
import { Local } from "./local.js";
import { checkName, type Path } from "./path.js";
import { readQuickDb } from "./quickdb.js";
import { Remote } from "./remote.js";
import { runAsync, type Step } from "./steps.js";
import { sync, type SyncResult } from "./sync.js";

export { CubbyError, type CubbyErrorCode } from "./errors.js";
export type { ExportData, HistoryItem, ImportOptions, ImportResult, ListOptions, SetOptions } from "./engine.js";
export type { Conditions, Where } from "./filter.js";
export type { Path } from "./path.js";
export type { SyncResult } from "./sync.js";
export { readQuickDb };

export interface ListResult<T = unknown> {
  entries: { key: string; value: T }[];
  /** Pass to the next `list()` call. `undefined` on the last page. */
  cursor: string | undefined;
}

export interface SharedOptions {
  /** Largest value allowed, in bytes of JSON. Default: 5 MB */
  maxValueBytes?: number;
  /** Earlier values kept per key, for `history()` and `undo()`. 0 turns it off. Default: 10 */
  history?: number;
  /** Encrypts values (not keys or table names). At least 12 characters. If you lose it, the data is lost. */
  encryptionKey?: string;
}

export interface CubbyOptions extends SharedOptions {
  /** Where the data lives. Missing folders are created. Default: `./cubby.sqlite` */
  path?: string;
}

export interface RemoteDBOptions extends SharedOptions {
  /** `postgres://…` (needs the `pg` package) or `mysql://…` (needs `mysql2`). */
  url: string;
  /** Most connections kept open. Use 1 on serverless hosts. Default: 5 */
  connections?: number;
}

type Runner = Pick<Backend, "engine" | "read" | "write">;

/** The methods for one table. */
export class Table {
  #run: Runner;
  #name: string;

  /** @internal */
  constructor(runner: Runner, name: string) {
    checkName(name, "Table name");
    this.#run = runner;
    this.#name = name;
  }

  get #engine(): Engine {
    return this.#run.engine;
  }

  /** Returns the value, or `undefined` if it is missing. */
  async get<T = unknown>(path: Path): Promise<T | undefined> {
    return this.#run.read(this.#engine.get(this.#name, path)) as Promise<T | undefined>;
  }

  /** True even when the stored value is `null`. */
  async has(path: Path): Promise<boolean> {
    return (await this.get(path)) !== undefined;
  }

  /** Creates or replaces a value, creating missing parent objects. */
  async set(path: Path, value: unknown, options?: SetOptions): Promise<void> {
    return this.#run.write(this.#engine.set(this.#name, path, value, options));
  }

  /** Removes a key or one field. Returns whether it existed. */
  async delete(path: Path): Promise<boolean> {
    return this.#run.write(this.#engine.delete(this.#name, path));
  }

  /** Adds to a number, starting at 0. Returns the new total. */
  async add(path: Path, amount: number): Promise<number> {
    return this.#run.write(this.#engine.add(this.#name, path, amount));
  }

  /** Appends to a list, starting empty. Returns the new list. */
  async push<T = unknown>(path: Path, value: T): Promise<T[]> {
    return this.#run.write(this.#engine.push(this.#name, path, value)) as Promise<T[]>;
  }

  /** Removes every list item deeply equal to `value`. Returns the new list. */
  async pull<T = unknown>(path: Path, value: T): Promise<T[]> {
    return this.#run.write(this.#engine.pull(this.#name, path, value)) as Promise<T[]>;
  }

  /** Returns one page of entries in key order. */
  async list<T = unknown>(options?: ListOptions): Promise<ListResult<T>> {
    return this.#run.read(this.#engine.list(this.#name, options)) as Promise<ListResult<T>>;
  }

  /** Makes a key disappear after `ttl` milliseconds, or never with `null`. Returns whether it exists. */
  async expire(key: string, ttl: number | null): Promise<boolean> {
    return this.#run.write(this.#engine.expire(this.#name, key, ttl));
  }

  /** Milliseconds left, `null` if the key never expires, or `undefined` if it is missing. */
  async ttl(key: string): Promise<number | null | undefined> {
    return this.#run.read(this.#engine.ttl(this.#name, key));
  }

  /** Earlier values of a key, newest first. Works for deleted keys too. */
  async history<T = unknown>(key: string): Promise<HistoryItem<T>[]> {
    return this.#run.read(this.#engine.history(this.#name, key)) as Promise<HistoryItem<T>[]>;
  }

  /** Brings back the previous value, even after `delete()`. Undo again to redo. Returns whether there was one. */
  async undo(key: string): Promise<boolean> {
    return this.#run.write(this.#engine.restore(this.#name, key));
  }

  /** Brings back one version listed by `history()`. */
  async restore(key: string, version: number): Promise<boolean> {
    return this.#run.write(this.#engine.restore(this.#name, key, version));
  }

  /** Forgets the earlier values of a key, for data that must really be gone. */
  async clearHistory(key: string): Promise<void> {
    return this.#run.write(this.#engine.clearHistory(this.#name, key));
  }
}

/** The synchronous methods available inside `CubbyDB.transaction()`. */
export class TransactionTable {
  #engine: Engine;
  #run: <T>(step: Step<T>) => T;
  #name: string;

  /** @internal */
  constructor(engine: Engine, run: <T>(step: Step<T>) => T, name: string) {
    checkName(name, "Table name");
    this.#engine = engine;
    this.#run = run;
    this.#name = name;
  }

  get<T = unknown>(path: Path): T | undefined {
    return this.#run(this.#engine.get(this.#name, path)) as T | undefined;
  }

  has(path: Path): boolean {
    return this.get(path) !== undefined;
  }

  set(path: Path, value: unknown, options?: SetOptions): void {
    this.#run(this.#engine.set(this.#name, path, value, options));
  }

  delete(path: Path): boolean {
    return this.#run(this.#engine.delete(this.#name, path));
  }

  add(path: Path, amount: number): number {
    return this.#run(this.#engine.add(this.#name, path, amount));
  }

  push<T = unknown>(path: Path, value: T): T[] {
    return this.#run(this.#engine.push(this.#name, path, value)) as T[];
  }

  pull<T = unknown>(path: Path, value: T): T[] {
    return this.#run(this.#engine.pull(this.#name, path, value)) as T[];
  }

  list<T = unknown>(options?: ListOptions): ListResult<T> {
    return this.#run(this.#engine.list(this.#name, options)) as ListResult<T>;
  }

  expire(key: string, ttl: number | null): boolean {
    return this.#run(this.#engine.expire(this.#name, key, ttl));
  }
}

export class Transaction extends TransactionTable {
  #engine: Engine;
  #run: <T>(step: Step<T>) => T;

  /** @internal */
  constructor(engine: Engine, run: <T>(step: Step<T>) => T) {
    super(engine, run, "main");
    this.#engine = engine;
    this.#run = run;
  }

  table(name: string): TransactionTable {
    return new TransactionTable(this.#engine, this.#run, name);
  }
}

/** The same methods as the database, inside `RemoteDB.transaction()`. */
export class RemoteTransaction extends Table {
  #run: Runner;

  /** @internal */
  constructor(runner: Runner) {
    super(runner, "main");
    this.#run = runner;
  }

  table(name: string): Table {
    return new Table(this.#run, name);
  }
}

const finished = () => new CubbyError("CLOSED", "This transaction has already finished.");

/** What a local and a remote database have in common. */
export abstract class Database extends Table {
  #backend: Backend;

  /** @internal */
  constructor(backend: Backend) {
    super(backend, "main");
    this.#backend = backend;
  }

  /** @internal */
  static backendOf(db: Database): Backend {
    return db.#backend;
  }

  /** The same methods on a separate table. It is created by its first write. */
  table(name: string): Table {
    return new Table(this.#backend, name);
  }

  /** Returns every table as plain data, ready for `JSON.stringify`. History is not included. */
  async export(): Promise<ExportData> {
    return this.#backend.snapshot(this.#backend.engine.export());
  }

  /** Adds data from `export()` or `readQuickDb()`. Saves all of it, or nothing. */
  async import(data: ExportData, options?: ImportOptions): Promise<ImportResult> {
    return this.#backend.write(this.#backend.engine.import(data, options));
  }

  /** Releases the file or connections. Safe to call twice. */
  async close(): Promise<void> {
    return this.#backend.close();
  }
}

/** A database in one local SQLite file. */
export class CubbyDB extends Database {
  #local: Local;
  #syncs = new Map<Database, Promise<SyncResult>>();

  constructor({ path = "cubby.sqlite", ...options }: CubbyOptions = {}) {
    const local = new Local(path, options);
    super(local.asBackend());
    this.#local = local;
  }

  /** Saves every change made through `tx`, or none if the callback throws. The callback must be synchronous. */
  async transaction<T>(fn: (tx: Transaction) => T): Promise<T> {
    const local = this.#local;
    if (local.inTransaction) throw new CubbyError("TYPE_MISMATCH", "transaction() cannot run inside another transaction.");
    let done = false;
    const tx = new Transaction(local.engine, (step) => {
      if (done) throw finished();
      return local.write(step);
    });
    try {
      return local.transaction(() => {
        local.read(local.engine.begin());
        const result = fn(tx);
        if (typeof (result as PromiseLike<unknown> | null)?.then === "function") {
          // It will fail on its next tx call; the error below already says why.
          (result as PromiseLike<unknown>).then(undefined, () => {});
          throw new CubbyError("TYPE_MISMATCH", "transaction() needs a synchronous callback. Do async work before it. Nothing was saved.");
        }
        return result;
      });
    } finally {
      done = true;
    }
  }

  /** Copies the database into a new file, even while other processes are writing. */
  async backup(path: string): Promise<void> {
    if (this.#local.inTransaction) throw new CubbyError("TYPE_MISMATCH", "backup() cannot run inside a transaction.");
    this.#local.backup(path);
  }

  /** Exchanges changes with a server. If both sides changed a key, the later change wins. */
  async sync(remote: RemoteDB): Promise<SyncResult> {
    // Two at once would do the same work twice.
    let running = this.#syncs.get(remote);
    if (!running) {
      running = sync(Database.backendOf(this), Database.backendOf(remote)).finally(() => this.#syncs.delete(remote));
      this.#syncs.set(remote, running);
    }
    return running;
  }
}

/** A database in Postgres or MySQL, for serverless hosts and apps on several servers. */
export class RemoteDB extends Database {
  #remote: Remote;

  constructor({ url, ...options }: RemoteDBOptions) {
    const remote = new Remote(url, options);
    super(remote);
    this.#remote = remote;
  }

  /** Saves every change made through `tx`, or none if the callback throws. Unlike the local one, the callback is async. */
  async transaction<T>(fn: (tx: RemoteTransaction) => Promise<T>): Promise<T> {
    let done = false;
    try {
      return await this.#remote.transaction(async (execute) => {
        // One at a time, so calls made together cannot overwrite each other.
        let last: Promise<unknown> = Promise.resolve();
        const run = <R>(step: Step<R>): Promise<R> => {
          if (done) return Promise.reject(finished());
          const result = last.then(() => {
            if (done) throw finished();
            return runAsync(step, execute);
          });
          last = result.catch(() => {});
          return result;
        };
        try {
          const result = await fn(new RemoteTransaction({ engine: this.#remote.engine, read: run, write: run }));
          // Calls the callback did not wait for still belong to the transaction.
          await last;
          return result;
        } finally {
          // Nothing may reach the connection after COMMIT or ROLLBACK: it would be saved on its own.
          done = true;
          await last;
        }
      });
    } finally {
      done = true;
    }
  }
}
