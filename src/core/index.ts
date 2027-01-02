import type { Backend } from "./backend.js";
import type { CountOptions, DeleteOptions, Engine, ExportData, HistoryItem, ImportOptions, ImportResult, LimitOptions, LimitResult, ListOptions, SetOptions } from "./engine.js";
import { CubbyError } from "./errors.js";
import { Local } from "./local.js";
import { checkName, type Path } from "./path.js";
import { Remote } from "./remote.js";
import { runAsync, type Step } from "./steps.js";
import { sync, type SyncResult } from "./sync.js";
import type { At, HasField, HasList, HasNumber, ItemOf, Loose, Main, Typed } from "./types.js";
import { Watcher, type WatchedChange } from "./watch.js";

export { CubbyError, type CubbyErrorCode } from "./errors.js";
export type { CountOptions, DeleteOptions, ExportData, HistoryItem, ImportOptions, ImportResult, LimitOptions, LimitResult, ListOptions, SetOptions } from "./engine.js";
export type { Conditions, Where } from "./filter.js";
export type { Path } from "./path.js";
export type { SyncResult } from "./sync.js";
export type { WatchedChange } from "./watch.js";
export { keyvStore, sessionStore } from "./adapters.js";
export { readImport, readQuickDb, type ReadImportOptions } from "./importers.js";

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

type Runner = Pick<Backend, "engine" | "read" | "write"> & { watcher?: Watcher };

/** Values being made by `cache()`, so that calls made together share one. */
const making = new WeakMap<Engine, Map<string, Promise<unknown>>>();

/** The methods for one table. `V` is the type of its values, if the database was given one. */
export class Table<V = unknown> {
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
  get<T = unknown>(path: Loose<V>): Promise<T | undefined>;
  get<P extends Typed<V>>(path: HasField<V, P>): Promise<At<V, P> | undefined>;
  async get(path: Path): Promise<any> {
    return this.#run.read(this.#engine.get(this.#name, path));
  }

  /** True even when the stored value is `null`. */
  async has(path: Path): Promise<boolean> {
    return (await this.#run.read(this.#engine.get(this.#name, path))) !== undefined;
  }

  /** Creates or replaces a value, creating missing parent objects. */
  set(path: Loose<V>, value: unknown, options?: SetOptions): Promise<void>;
  set<P extends Typed<V>>(path: HasField<V, P>, value: At<V, P>, options?: SetOptions): Promise<void>;
  async set(path: Path, value: unknown, options?: SetOptions): Promise<void> {
    return this.#run.write(this.#engine.set(this.#name, path, value, options));
  }

  /** Changes a value with a function of the current one, with nothing in between. Returns the new value. */
  update<T = unknown>(path: Loose<V>, change: (current: T | undefined) => T): Promise<T>;
  update<P extends Typed<V>>(path: HasField<V, P>, change: (current: At<V, P> | undefined) => At<V, P>): Promise<At<V, P>>;
  async update(path: Path, change: (current: any) => unknown): Promise<any> {
    return this.#run.write(this.#engine.update(this.#name, path, change));
  }

  /** Removes a key or one field. Returns whether it existed. */
  async delete(path: Path, options?: DeleteOptions): Promise<boolean> {
    return this.#run.write(this.#engine.delete(this.#name, path, options));
  }

  /** Removes every key. Returns how many there were. Each can still be brought back with `undo()`. */
  async clear(): Promise<number> {
    return this.#run.write(this.#engine.clear(this.#name));
  }

  /** Adds to a number, starting at 0. Returns the new total. */
  add(path: Loose<V>, amount: number): Promise<number>;
  add<P extends Typed<V>>(path: HasNumber<V, P>, amount: number): Promise<number>;
  async add(path: Path, amount: number): Promise<number> {
    return this.#run.write(this.#engine.add(this.#name, path, amount));
  }

  /** Subtracts from a number, starting at 0. Returns the new total, which may be below 0. */
  sub(path: Loose<V>, amount: number): Promise<number>;
  sub<P extends Typed<V>>(path: HasNumber<V, P>, amount: number): Promise<number>;
  async sub(path: Path, amount: number): Promise<number> {
    return this.#run.write(this.#engine.sub(this.#name, path, amount));
  }

  /** Appends to a list, starting empty. Returns the new list. */
  push<T = unknown>(path: Loose<V>, value: T): Promise<T[]>;
  push<P extends Typed<V>>(path: HasList<V, P>, value: ItemOf<V, P>): Promise<ItemOf<V, P>[]>;
  async push(path: Path, value: unknown): Promise<any[]> {
    return this.#run.write(this.#engine.push(this.#name, path, value));
  }

  /** Removes every list item deeply equal to `value`. Returns the new list. */
  pull<T = unknown>(path: Loose<V>, value: T): Promise<T[]>;
  pull<P extends Typed<V>>(path: HasList<V, P>, value: ItemOf<V, P>): Promise<ItemOf<V, P>[]>;
  async pull(path: Path, value: unknown): Promise<any[]> {
    return this.#run.write(this.#engine.pull(this.#name, path, value));
  }

  /** Counts entries. */
  async count(options?: CountOptions): Promise<number> {
    return this.#run.read(this.#engine.count(this.#name, options));
  }

  /** Makes filters and sorting on one field fast. Does nothing if the index exists, so call it when your app starts. */
  async index(field: string): Promise<void> {
    return this.#run.write(this.#engine.index(this.#name, field));
  }

  /** Removes an index. Returns whether it existed. */
  async dropIndex(field: string): Promise<boolean> {
    return this.#run.write(this.#engine.dropIndex(this.#name, field));
  }

  /**
   * Returns the saved value of a key, or makes one, saves it for `ttl` milliseconds and returns that.
   * Calls made together in this process wait for the same one.
   */
  async cache<T = V>(key: string, ttl: number, make: () => T | Promise<T>): Promise<T> {
    const saved = (await this.#run.read(this.#engine.get(this.#name, [key]))) as T | undefined;
    if (saved !== undefined) return saved;
    let mine = making.get(this.#engine);
    if (!mine) making.set(this.#engine, (mine = new Map()));
    const id = `${this.#name}\0${key}`;
    let running = mine.get(id) as Promise<T> | undefined;
    if (!running) {
      running = (async () => {
        const value = await make();
        await this.#run.write(this.#engine.set(this.#name, [key], value, { ttl, history: false }));
        // As it will be read next time: a Date has become text.
        return JSON.parse(JSON.stringify(value)) as T;
      })().finally(() => mine.delete(id));
      mine.set(id, running);
    }
    return running;
  }

  /** Counts one use of `key` and tells whether it is allowed: at most `max` in every `per` milliseconds. */
  async limit(key: string, options: LimitOptions): Promise<LimitResult> {
    return this.#run.write(this.#engine.limit(this.#name, key, options));
  }

  /**
   * Calls back when a value changes, no matter which process changed it: with the new value for a path,
   * or with every changed entry of this table. Returns a function that stops it.
   */
  watch<T = unknown>(path: Loose<V>, listener: (value: T | undefined) => void): Promise<() => void>;
  watch(listener: (change: WatchedChange<V>) => void): Promise<() => void>;
  watch<P extends Typed<V>>(path: HasField<V, P>, listener: (value: At<V, P> | undefined) => void): Promise<() => void>;
  async watch(path: Path | ((change: WatchedChange<any>) => void), listener?: (value: any) => void): Promise<() => void> {
    const { watcher } = this.#run;
    if (!watcher) throw new CubbyError("TYPE_MISMATCH", "watch() cannot be used inside a transaction.");
    return typeof path === "function" ? watcher.table(this.#name, path) : watcher.path(this.#name, path, listener!);
  }

  /** Returns one page of entries, in key order or ordered by a field. */
  async list<T = V>(options?: ListOptions): Promise<ListResult<T>> {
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
  async history<T = V>(key: string): Promise<HistoryItem<T>[]> {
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
export class TransactionTable<V = unknown> {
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

  get<T = unknown>(path: Loose<V>): T | undefined;
  get<P extends Typed<V>>(path: HasField<V, P>): At<V, P> | undefined;
  get(path: Path): any {
    return this.#run(this.#engine.get(this.#name, path));
  }

  has(path: Path): boolean {
    return this.#run(this.#engine.get(this.#name, path)) !== undefined;
  }

  set(path: Loose<V>, value: unknown, options?: SetOptions): void;
  set<P extends Typed<V>>(path: HasField<V, P>, value: At<V, P>, options?: SetOptions): void;
  set(path: Path, value: unknown, options?: SetOptions): void {
    this.#run(this.#engine.set(this.#name, path, value, options));
  }

  update<T = unknown>(path: Loose<V>, change: (current: T | undefined) => T): T;
  update<P extends Typed<V>>(path: HasField<V, P>, change: (current: At<V, P> | undefined) => At<V, P>): At<V, P>;
  update(path: Path, change: (current: any) => unknown): any {
    return this.#run(this.#engine.update(this.#name, path, change));
  }

  delete(path: Path, options?: DeleteOptions): boolean {
    return this.#run(this.#engine.delete(this.#name, path, options));
  }

  clear(): number {
    return this.#run(this.#engine.clear(this.#name));
  }

  count(options?: CountOptions): number {
    return this.#run(this.#engine.count(this.#name, options));
  }

  add(path: Loose<V>, amount: number): number;
  add<P extends Typed<V>>(path: HasNumber<V, P>, amount: number): number;
  add(path: Path, amount: number): number {
    return this.#run(this.#engine.add(this.#name, path, amount));
  }

  sub(path: Loose<V>, amount: number): number;
  sub<P extends Typed<V>>(path: HasNumber<V, P>, amount: number): number;
  sub(path: Path, amount: number): number {
    return this.#run(this.#engine.sub(this.#name, path, amount));
  }

  push<T = unknown>(path: Loose<V>, value: T): T[];
  push<P extends Typed<V>>(path: HasList<V, P>, value: ItemOf<V, P>): ItemOf<V, P>[];
  push(path: Path, value: unknown): any[] {
    return this.#run(this.#engine.push(this.#name, path, value));
  }

  pull<T = unknown>(path: Loose<V>, value: T): T[];
  pull<P extends Typed<V>>(path: HasList<V, P>, value: ItemOf<V, P>): ItemOf<V, P>[];
  pull(path: Path, value: unknown): any[] {
    return this.#run(this.#engine.pull(this.#name, path, value));
  }

  list<T = V>(options?: ListOptions): ListResult<T> {
    return this.#run(this.#engine.list(this.#name, options)) as ListResult<T>;
  }

  expire(key: string, ttl: number | null): boolean {
    return this.#run(this.#engine.expire(this.#name, key, ttl));
  }
}

export class Transaction<S extends object = Record<string, unknown>> extends TransactionTable<Main<S>> {
  #engine: Engine;
  #run: <T>(step: Step<T>) => T;

  /** @internal */
  constructor(engine: Engine, run: <T>(step: Step<T>) => T) {
    super(engine, run, "main");
    this.#engine = engine;
    this.#run = run;
  }

  table<N extends keyof S & string>(name: N): TransactionTable<S[N]> {
    return new TransactionTable(this.#engine, this.#run, name);
  }
}

/** The same methods as the database, inside `RemoteDB.transaction()`. */
export class RemoteTransaction<S extends object = Record<string, unknown>> extends Table<Main<S>> {
  #run: Runner;

  /** @internal */
  constructor(runner: Runner) {
    super(runner, "main");
    this.#run = runner;
  }

  table<N extends keyof S & string>(name: N): Table<S[N]> {
    return new Table(this.#run, name);
  }
}

const finished = () => new CubbyError("CLOSED", "This transaction has already finished.");

/** What a local and a remote database have in common. */
export abstract class Database<S extends object = Record<string, unknown>> extends Table<Main<S>> {
  #backend: Backend;
  #runner: Runner & { watcher: Watcher };

  /** @internal */
  constructor(backend: Backend) {
    const runner = {
      engine: backend.engine,
      read: <T>(step: Step<T>) => backend.read(step),
      write: <T>(step: Step<T>) => backend.write(step),
      watcher: new Watcher(backend),
    };
    super(runner, "main");
    this.#backend = backend;
    this.#runner = runner;
  }

  /** @internal */
  static backendOf(db: Database<any>): Backend {
    return db.#backend;
  }

  /** The same methods on a separate table. It is created by its first write. */
  table<N extends keyof S & string>(name: N): Table<S[N]> {
    return new Table(this.#runner, name);
  }

  /** The tables and how many entries each has, by name. */
  async tables(): Promise<{ name: string; count: number }[]> {
    return this.#backend.read(this.#backend.engine.tables());
  }

  /** Gives a table another name. Its entries, history and indexes stay. Returns whether it existed. */
  async renameTable(from: keyof S & string, to: keyof S & string): Promise<boolean> {
    checkName(to, "Table name");
    const { engine } = this.#backend;
    return this.#backend.write((function* () {
      if (!(yield* engine.hasTable(from))) return false;
      if (from === to) return true;
      if (yield* engine.hasTable(to)) throw new CubbyError("INVALID_PATH", `A table named "${to}" already exists.`);
      yield* engine.renameTable(from, to);
      return true;
    })());
  }

  /** Removes a table with its entries, their history and its indexes. This cannot be undone. Returns whether it existed. */
  async dropTable(name: keyof S & string): Promise<boolean> {
    const { engine } = this.#backend;
    return this.#backend.write((function* () {
      if (!(yield* engine.hasTable(name))) return false;
      yield* engine.dropTable(name);
      return true;
    })());
  }

  /** Returns every table as plain data, ready for `JSON.stringify`. History is not included. */
  async export(): Promise<ExportData> {
    return this.#backend.snapshot(this.#backend.engine.export());
  }

  /** Adds data from `export()` or `readImport()`. Saves all of it, or nothing. */
  async import(data: ExportData, options?: ImportOptions): Promise<ImportResult> {
    return this.#backend.write(this.#backend.engine.import(data, options));
  }

  /** Releases the file or connections. Safe to call twice. */
  async close(): Promise<void> {
    await this.#backend.close();
    this.#runner.watcher.stop();
  }
}

/** A database in one local SQLite file. */
export class CubbyDB<S extends object = Record<string, unknown>> extends Database<S> {
  #local: Local;
  #syncs = new Map<Database<any>, Promise<SyncResult>>();

  constructor({ path = "cubby.sqlite", ...options }: CubbyOptions = {}) {
    const local = new Local(path, options);
    super(local.asBackend());
    this.#local = local;
  }

  /** Saves every change made through `tx`, or none if the callback throws. The callback must be synchronous. */
  async transaction<T>(fn: (tx: Transaction<S>) => T): Promise<T> {
    const local = this.#local;
    if (local.inTransaction) throw new CubbyError("TYPE_MISMATCH", "transaction() cannot run inside another transaction.");
    let done = false;
    const tx = new Transaction<S>(local.engine, (step) => {
      if (done) throw finished();
      return local.read(step);
    });
    return local.write(() => {
      try {
        const result = fn(tx);
        if (typeof (result as PromiseLike<unknown> | null)?.then === "function") {
          // It will fail on its next tx call; the error below already says why.
          (result as PromiseLike<unknown>).then(undefined, () => {});
          throw new CubbyError("TYPE_MISMATCH", "transaction() needs a synchronous callback. Do async work before it. Nothing was saved.");
        }
        return result;
      } finally {
        // At once: a later tx call would be saved on its own.
        done = true;
      }
    });
  }

  /** Copies the database into a new file, even while other processes are writing. */
  async backup(path: string): Promise<void> {
    if (this.#local.inTransaction) throw new CubbyError("TYPE_MISMATCH", "backup() cannot run inside a transaction.");
    await this.#local.backup(path);
  }

  /** Exchanges changes with a server. If both sides changed a key, the later change wins. */
  async sync(remote: RemoteDB<any>): Promise<SyncResult> {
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
export class RemoteDB<S extends object = Record<string, unknown>> extends Database<S> {
  #remote: Remote;

  constructor({ url, ...options }: RemoteDBOptions) {
    const remote = new Remote(url, options);
    super(remote);
    this.#remote = remote;
  }

  /** Saves every change made through `tx`, or none if the callback throws. Unlike the local one, the callback is async. */
  async transaction<T>(fn: (tx: RemoteTransaction<S>) => Promise<T>): Promise<T> {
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
          const result = await fn(new RemoteTransaction<S>({ engine: this.#remote.engine, read: run, write: run }));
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
