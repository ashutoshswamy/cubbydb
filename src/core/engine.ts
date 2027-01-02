// Every rule and every SQL statement, for all three databases.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Cipher } from "./crypto.js";
import { CubbyError } from "./errors.js";
import { compileWhere, conditionsOf, type Conditions, type Where } from "./filter.js";
import { checkName, fieldParts, parsePath, readAt, removeAt, writeAt, type ParsedPath, type Path } from "./path.js";
import { run, select, type Param, type Step } from "./steps.js";
import { encode } from "./value.js";

export type Dialect = "sqlite" | "postgres" | "mysql";

export interface EngineOptions {
  maxValueBytes: number;
  /** Earlier values kept per key. Unset means whatever the database already uses. */
  history: number | undefined;
  encryptionKey: string | undefined;
}

/** `value` is JSON text, already decrypted. */
export interface Row {
  tbl: string;
  key: string;
  value: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
}

export interface Change {
  tbl: string;
  key: string;
  /** JSON text, or null to delete. */
  value: string | null;
  expiresAt: number | null;
  /** When the change was made. Default: now. */
  updatedAt?: number;
  /** False keeps the value it replaces out of the history. */
  history?: boolean;
}

/** A change that has been saved. */
export type StoredChange = Required<Omit<Change, "history">> & { version: number };

export interface DeleteOptions {
  /** False forgets the old value instead of keeping it for `undo()`. Default: true */
  history?: boolean;
}

export interface SetOptions extends DeleteOptions {
  /** Milliseconds until the entry disappears. */
  ttl?: number;
}

export interface CountOptions {
  /** Only keys starting with this. */
  prefix?: string;
  /** Only entries whose fields match. */
  where?: Where;
}

export interface LimitOptions {
  /** How many are allowed in each period. */
  max: number;
  /** The length of the period in milliseconds. It starts with the first one. */
  per: number;
}

export interface LimitResult {
  allowed: boolean;
  remaining: number;
  /** Milliseconds until the count starts again. */
  resetIn: number;
}

export interface ListOptions extends CountOptions {
  /** Entries per page. Default: 100 */
  limit?: number;
  /** The `cursor` returned by the previous page. */
  cursor?: string;
  /** Order by this field, or by the whole value with `true`. Entries without a number or text there are left out. */
  sort?: string | true;
  /** With `sort`: highest first. */
  desc?: boolean;
}

export interface HistoryItem<T = unknown> {
  version: number;
  value: T;
  savedAt: number;
  /** When it was replaced or deleted. */
  replacedAt: number;
}

export interface ExportData {
  format: "cubbydb";
  version: 1;
  tables: { name: string; entries: { key: string; value: unknown; expiresAt?: number }[] }[];
}

export interface ImportOptions {
  /** What to do with keys that already exist. Default: "replace" */
  existing?: "replace" | "skip";
  /** Count what would happen without saving anything. */
  preview?: boolean;
}

export interface ImportResult {
  added: number;
  replaced: number;
  skipped: number;
  unchanged: number;
}

export interface User {
  name: string;
  role: "viewer" | "editor";
  password: string;
}

export interface SearchOptions {
  q?: string;
  inValues?: boolean;
  where?: Where;
  limit: number;
  cursor?: string;
}

type Id = Pick<Row, "tbl" | "key">;
/** A condition and its parameters. */
type Sql = [string, ...Param[]];
type Index = { id: number; tbl: string; field: string };
/** What `sort` compares: a number, or text. */
type SortKey = { by: number | string; key: string };

const COLUMNS = (value = "value") =>
  `tbl, "key", ${value} AS value, version, created_at AS "createdAt", updated_at AS "updatedAt", expires_at AS "expiresAt"`;
const ALIVE = "(expires_at IS NULL OR expires_at > ?)";
const HOUR_MS = 60 * 60 * 1000;
/** Deletion notes are kept at least this long where sync may need them. */
const SYNCED_NOTES_MS = 30 * 24 * HOUR_MS;
/** `version` was the latest change at `at`. Notes up to `pruned` are gone. */
type PruneMark = { version: number; at: number; pruned: number };
const BATCH_ROWS = 200;
const BATCH_CHARS = 1024 * 1024;

export const idText = ({ tbl, key }: Id) => `${tbl}\0${key}`;
const idParams = (ids: Id[]): Param[] => ids.flatMap(({ tbl, key }) => [tbl, key]);
const matchIds = (ids: Id[]) => `(${ids.map(() => '(tbl = ? AND "key" = ?)').join(" OR ")})`;
const placeholders = (rows: number, columns: number) => Array(rows).fill(`(${Array(columns).fill("?").join(", ")})`).join(", ");

/** Small enough for every database's limits on parameters and packet size. */
function* batches<T extends object>(items: T[]): Generator<T[]> {
  let batch: T[] = [];
  let size = 0;
  for (const item of items) {
    const length = "value" in item && typeof item.value === "string" ? item.value.length : 0;
    if (batch.length === BATCH_ROWS || (batch.length > 0 && size + length > BATCH_CHARS)) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(item);
    size += length;
  }
  if (batch.length > 0) yield batch;
}

/** The conditions an index can answer. */
const SIGNS: Partial<Record<keyof Conditions, string>> = { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" };
/** Rows read at once when looking through a table. */
const SCAN_ROWS = 500;

/**
 * Text and fixed values as an index stores them. UTF-16 in hex sorts in the same
 * order as JavaScript compares. Long text is cut, so a match must be checked again.
 */
const indexText = (value: string | boolean | null) => (typeof value === "string" ? `s${Buffer.from(value.slice(0, 64), "utf16le").swap16().toString("hex")}` : String(value));

/** Whether `indexText` may have left something out. */
const isCut = (text: string) => text.length > 64 * 4;

/** Numbers come before text, and equal values are in key order. */
function compareSort(a: SortKey, b: SortKey): number {
  if (typeof a.by !== typeof b.by) return typeof a.by === "number" ? -1 : 1;
  if (a.by !== b.by) return a.by < b.by ? -1 : 1;
  return Buffer.compare(Buffer.from(a.key), Buffer.from(b.key));
}

/** Characters of JSON per entry in a list: enough for Studio to show the first fields. */
const PREVIEW_LENGTH = 1000;

export class Engine {
  readonly dialect: Dialect;
  readonly options: EngineOptions;
  #cipher: Cipher | undefined;
  #history = 10;
  /** When to look again for deletion notes to remove. */
  #pruneAt = 0;

  constructor(dialect: Dialect, options: Partial<EngineOptions>) {
    const { maxValueBytes = 5 * 1024 * 1024, history, encryptionKey } = options;
    if (!(maxValueBytes > 0)) throw new CubbyError("INVALID_VALUE", "maxValueBytes must be a positive number.");
    if (history !== undefined && (!Number.isSafeInteger(history) || history < 0)) throw new CubbyError("INVALID_VALUE", "history must be a whole number from 0 up.");
    if (encryptionKey !== undefined && (typeof encryptionKey !== "string" || encryptionKey.length < 12)) {
      throw new CubbyError("INVALID_VALUE", "encryptionKey must be a string of at least 12 characters.");
    }
    this.dialect = dialect;
    this.options = { maxValueBytes, history, encryptionKey };
  }

  // Opening and transactions

  /** Run at the start of every write transaction. */
  *begin(): Step<void> {
    // Locking the one counter row lets a single writer in at a time, as SQLite does.
    if (this.dialect !== "sqlite") yield* select("SELECT version FROM cubby_counter WHERE id = 1 FOR UPDATE");
    yield* this.#prune();
    const now = Date.now();
    if ((yield* select("SELECT tbl FROM cubby_entries WHERE expires_at <= ? LIMIT 1", now)).length === 0) return;
    // Sync must hear about these too: the other side may hold an older value that never expires.
    // Dated by the last write, so that a later change over there wins.
    const version = yield* this.#nextVersions(1);
    yield* run(`INSERT INTO cubby_deletions (tbl, "key", version, deleted_at) SELECT tbl, "key", ${version}, updated_at FROM cubby_entries WHERE expires_at <= ?`, now);
    // What expires is gone for good, and so are its earlier values.
    yield* run('DELETE FROM cubby_history WHERE (tbl, "key") IN (SELECT tbl, "key" FROM cubby_entries WHERE expires_at <= ?)', now);
    yield* run("DELETE FROM cubby_entries WHERE expires_at <= ?", now);
  }

  /**
   * Removes old deletion notes. They have no date of their own that could be used (an expired
   * key is dated by its last write), so this remembers the change number of some moment, and
   * once that is long enough ago, removes every note up to that number.
   */
  *#prune(): Step<void> {
    const now = Date.now();
    if (now < this.#pruneAt) return;
    this.#pruneAt = now + HOUR_MS;
    const mark = yield* this.#pruneMark();
    // A server cannot know who syncs with it. A file that never did only needs its notes for watch().
    const synced = this.dialect !== "sqlite" || (yield* select("SELECT name FROM cubby_meta WHERE name LIKE 'sync:%' LIMIT 1")).length > 0;
    if (mark && now >= mark.at && now - mark.at < (synced ? SYNCED_NOTES_MS : HOUR_MS)) return;
    let pruned = mark?.pruned ?? 0;
    // A mark from the future means that the clock was wrong, so start over from now.
    if (mark && now >= mark.at) {
      yield* run("DELETE FROM cubby_deletions WHERE version <= ?", mark.version);
      pruned = mark.version;
    }
    yield* this.setMeta("prune", JSON.stringify({ version: yield* this.version(), at: now, pruned } satisfies PruneMark));
  }

  *#pruneMark(): Step<PruneMark | undefined> {
    const saved = yield* this.meta("prune");
    return saved === undefined ? undefined : (JSON.parse(saved) as PruneMark);
  }

  /** Deletions up to this change number may be forgotten. */
  *pruned(): Step<number> {
    return (yield* this.#pruneMark())?.pruned ?? 0;
  }

  /** Whether opening may have to save a setting. */
  get hasSettings(): boolean {
    return this.options.encryptionKey !== undefined || this.options.history !== undefined;
  }

  /** Loads the settings kept in the database and checks the encryption key. With `create`, also saves new ones. */
  *unlock(create: boolean): Step<void> {
    if (create && !(yield* this.meta("id"))) yield* this.setMeta("id", randomUUID());
    // Kept in the database, so that Studio does not trim the history an app asked for.
    const saved = Number((yield* this.meta("history")) ?? 10);
    this.#history = this.options.history ?? saved;
    if (create && this.#history !== saved) yield* this.setMeta("history", String(this.#history));
    const { encryptionKey } = this.options;
    const stored = yield* this.meta("encryption");
    if (!stored) {
      if (!encryptionKey) return;
      const [used] = yield* select('SELECT "key" FROM cubby_entries UNION ALL SELECT "key" FROM cubby_history LIMIT 1');
      if (used || !create) {
        throw new CubbyError("WRONG_KEY", "This database is not encrypted. Open it without a key, or export it and import it into a new encrypted one.");
      }
      this.#cipher = new Cipher(encryptionKey);
      yield* this.setMeta("encryption", JSON.stringify({ salt: this.#cipher.salt, check: this.#cipher.seal("cubbydb", "check") }));
      return;
    }
    if (!encryptionKey) throw new CubbyError("WRONG_KEY", "This database is encrypted. Pass its encryptionKey (CUBBYDB_KEY on the command line).");
    const { salt, check } = JSON.parse(stored) as { salt: string; check: string };
    const cipher = new Cipher(encryptionKey, salt);
    cipher.open(check, "check");
    this.#cipher = cipher;
  }

  *meta(name: string): Step<string | undefined> {
    const [row] = yield* select<{ value: string }>("SELECT value FROM cubby_meta WHERE name = ?", name);
    return row?.value;
  }

  *setMeta(name: string, value: string): Step<void> {
    yield* run("DELETE FROM cubby_meta WHERE name = ?", name);
    yield* run("INSERT INTO cubby_meta (name, value) VALUES (?, ?)", name, value);
  }

  /** The number of the latest change. It grows with every write. */
  *version(): Step<number> {
    const [row] = yield* select<{ version: number }>("SELECT version FROM cubby_counter WHERE id = 1");
    return row!.version;
  }

  /** Reserves `count` version numbers and returns the first. */
  *#nextVersions(count: number): Step<number> {
    yield* run("UPDATE cubby_counter SET version = version + ? WHERE id = 1", count);
    return (yield* this.version()) - count + 1;
  }

  // Rows

  /** Encrypted text is stored as a JSON string, so the column always holds JSON. */
  #seal(value: string, key: string): string {
    return this.#cipher ? JSON.stringify(this.#cipher.seal(value, key)) : value;
  }

  #open<T extends { key: string; value: string }>(row: T): T {
    return this.#cipher ? { ...row, value: this.#cipher.open(JSON.parse(row.value), row.key) } : row;
  }

  *find(ids: Id[]): Step<Map<string, Row>> {
    const found = new Map<string, Row>();
    for (const batch of batches(ids)) {
      const rows = yield* select<Row>(`SELECT ${COLUMNS()} FROM cubby_entries WHERE ${matchIds(batch)} AND ${ALIVE}`, ...idParams(batch), Date.now());
      for (const row of rows) found.set(idText(row), this.#open(row));
    }
    return found;
  }

  *read(tbl: string, key: string): Step<Row | undefined> {
    const id = { tbl, key };
    return (yield* this.find([id])).get(idText(id));
  }

  /** The only code that changes entries. Records history, deletions and versions. */
  *write(changes: Change[]): Step<void> {
    const last = new Map(changes.map((change) => [idText(change), change]));
    for (const tbl of new Set([...last.values()].filter(({ value }) => value !== null).map(({ tbl }) => tbl))) {
      if (!(yield* this.hasTable(tbl))) yield* run("INSERT INTO cubby_tables (name, created_at) VALUES (?, ?)", tbl, Date.now());
    }
    // Asked every time, because another process may have added one.
    const indexes = yield* this.#indexes();
    for (const batch of batches([...last.values()])) yield* this.#writeBatch(batch, indexes);
  }

  *#writeBatch(batch: Change[], indexes: Index[]): Step<void> {
    const now = Date.now();
    // Raw rows: history keeps the encrypted text as it is.
    const old = new Map(
      (yield* select<Row>(`SELECT ${COLUMNS()} FROM cubby_entries WHERE ${matchIds(batch)}`, ...idParams(batch))).map((row) => [idText(row), row]),
    );
    const changes = batch.filter((change) => change.value !== null || old.has(idText(change)));
    if (changes.length === 0) return;
    let version = yield* this.#nextVersions(changes.length);

    const entries: Param[] = [];
    const deletions: Param[] = [];
    for (const change of changes) {
      const { tbl, key, value, expiresAt } = change;
      const before = old.get(idText(change));
      // Always later than the value it replaces, even if a clock is wrong, so that sync keeps it.
      const at = change.updatedAt ?? Math.max(now, (before?.updatedAt ?? 0) + 1);
      if (value === null) deletions.push(tbl, key, version, at);
      else entries.push(tbl, key, this.#seal(value, key), version, before?.createdAt ?? at, at, expiresAt);
      version++;
    }

    if (old.size > 0) {
      yield* this.#record(changes.flatMap((change) => {
        const before = old.get(idText(change));
        return before && change.history !== false && !this.#onlyExpiry(before, change) ? [before] : [];
      }), now);
      yield* run(`DELETE FROM cubby_entries WHERE ${matchIds(changes)}`, ...idParams(changes));
    }
    yield* run(`DELETE FROM cubby_deletions WHERE ${matchIds(changes)}`, ...idParams(changes));
    if (deletions.length > 0) {
      yield* run(`INSERT INTO cubby_deletions (tbl, "key", version, deleted_at) VALUES ${placeholders(deletions.length / 4, 4)}`, ...deletions);
    }
    if (entries.length > 0) {
      yield* run(
        `INSERT INTO cubby_entries (tbl, "key", value, version, created_at, updated_at, expires_at) VALUES ${placeholders(entries.length / 7, 7)}`,
        ...entries,
      );
      yield* this.#addToIndexes(changes.flatMap(({ tbl, key, value }) => (value === null ? [] : [{ tbl, key, value }])), indexes);
    }
  }

  /** Such a change replaces no value, so it must not push real ones out of the history. */
  #onlyExpiry(before: Row, change: Change): boolean {
    return change.value !== null && before.expiresAt !== change.expiresAt && this.#open(before).value === change.value;
  }

  *#record(rows: Row[], now: number): Step<void> {
    const keep = this.#history;
    if (keep === 0 || rows.length === 0) return;
    yield* run(
      `INSERT INTO cubby_history (tbl, "key", version, value, saved_at, replaced_at, expires_at) VALUES ${placeholders(rows.length, 7)}`,
      ...rows.flatMap(({ tbl, key, version, value, updatedAt, expiresAt }) => [tbl, key, version, value, updatedAt, now, expiresAt]),
    );
    const kept = yield* select<Id & { version: number }>(
      `SELECT tbl, "key", version FROM cubby_history WHERE ${matchIds(rows)} ORDER BY version DESC`,
      ...idParams(rows),
    );
    const seen = new Map<string, number>();
    const extra = kept.filter((row) => {
      const count = (seen.get(idText(row)) ?? 0) + 1;
      seen.set(idText(row), count);
      return count > keep;
    });
    for (const batch of batches(extra)) {
      yield* run(
        `DELETE FROM cubby_history WHERE ${batch.map(() => '(tbl = ? AND "key" = ? AND version = ?)').join(" OR ")}`,
        ...batch.flatMap(({ tbl, key, version }) => [tbl, key, version]),
      );
    }
  }

  // Indexes. Deleting or renaming entries reaches their index rows through foreign keys.

  *#indexes(): Step<Index[]> {
    return this.#cipher ? [] : yield* select<Index>("SELECT id, tbl, field FROM cubby_indexes");
  }

  *#addToIndexes(rows: Pick<Row, "tbl" | "key" | "value">[], indexes: Index[]): Step<void> {
    const found = rows.flatMap(({ tbl, key, value }) => {
      const mine = indexes.filter((index) => index.tbl === tbl);
      if (mine.length === 0) return [];
      const root: unknown = JSON.parse(value);
      return mine.flatMap(({ id, field }) => {
        const item = readAt(root, fieldParts(field));
        if (item === undefined || (typeof item === "object" && item !== null)) return [];
        return [{ row: [tbl, key, id, ...(typeof item === "number" ? [item, null] : [null, indexText(item as string | boolean | null)])] as Param[] }];
      });
    });
    for (const batch of batches(found)) {
      yield* run(`INSERT INTO cubby_index_rows (tbl, "key", idx, num, str) VALUES ${placeholders(batch.length, 5)}`, ...batch.flatMap(({ row }) => row));
    }
  }

  /** Makes filters and sorting on one field fast. Does nothing if the index exists. */
  *index(tbl: string, field: string): Step<void> {
    if (this.#cipher) throw new CubbyError("INVALID_VALUE", "An encrypted database cannot have indexes: they would store the field unencrypted.");
    fieldParts(field);
    if ((yield* this.#indexes()).some((index) => index.tbl === tbl && index.field === field)) return;
    if (!(yield* this.hasTable(tbl))) yield* this.createTable(tbl);
    const index = { id: yield* this.#nextVersions(1), tbl, field };
    yield* run("INSERT INTO cubby_indexes (id, tbl, field) VALUES (?, ?, ?)", index.id, tbl, field);
    let cursor: string | undefined;
    do {
      const page = yield* this.#scan(tbl, { limit: SCAN_ROWS, cursor });
      yield* this.#addToIndexes(page.entries, [index]);
      cursor = page.cursor;
    } while (cursor !== undefined);
  }

  *dropIndex(tbl: string, field: string): Step<boolean> {
    return (yield* run("DELETE FROM cubby_indexes WHERE tbl = ? AND field = ?", tbl, field)) > 0;
  }

  /** Conditions that use an index to skip rows. They may let too many through, never too few. */
  *#narrow(tbl: string, where: Where | undefined): Step<Sql[]> {
    if (!where) return [];
    const indexes = (yield* this.#indexes()).filter((index) => index.tbl === tbl);
    if (indexes.length === 0) return [];
    return conditionsOf(where).flatMap(({ field, name, wanted }): Sql[] => {
      const index = indexes.find((other) => other.field === field);
      const sign = SIGNS[name];
      if (!index || !sign) return [];
      const inIndex = (test: string, value: Param): Sql[] => [[`"key" IN (SELECT "key" FROM cubby_index_rows WHERE idx = ? AND ${test})`, index.id, value]];
      if (typeof wanted === "number") return Number.isFinite(wanted) ? inIndex(`num ${sign} ?`, wanted) : [];
      if (typeof wanted === "string") return inIndex(`str ${sign === "=" ? sign : `${sign[0]}=`} ?`, indexText(wanted));
      if (name === "eq" && (typeof wanted === "boolean" || wanted === null)) return inIndex("str = ?", indexText(wanted));
      return [];
    });
  }

  // The public methods

  *get(tbl: string, path: Path): Step<unknown> {
    const { key, rest } = parsePath(path);
    const row = yield* this.read(tbl, key);
    return row && readAt(JSON.parse(row.value), rest);
  }

  *set(tbl: string, path: Path, value: unknown, options: SetOptions = {}): Step<void> {
    const parsed = parsePath(path);
    // Checked first, so an error names what the caller passed.
    const text = encode(value, parsed.text, this.options.maxValueBytes);
    const { history } = options;
    if (parsed.rest.length === 0) {
      const expiresAt = options.ttl === undefined ? null : expiry(options.ttl);
      return yield* this.write([{ tbl, key: parsed.key, value: text, expiresAt, history }]);
    }
    if (options.ttl !== undefined) {
      throw new CubbyError("INVALID_PATH", `Cannot expire "${parsed.text}": only a whole key can expire. Use expire("${parsed.key}", ms).`);
    }
    yield* this.#update(tbl, parsed, () => JSON.parse(text), history);
  }

  *delete(tbl: string, path: Path, { history }: DeleteOptions = {}): Step<boolean> {
    const parsed = parsePath(path);
    const { key, rest } = parsed;
    const row = yield* this.read(tbl, key);
    if (!row) return false;
    if (rest.length === 0) {
      yield* this.write([{ tbl, key, value: null, expiresAt: null, history }]);
      return true;
    }
    const root: unknown = JSON.parse(row.value);
    if (!removeAt(root, rest)) return false;
    yield* this.write([{ tbl, key, value: JSON.stringify(root), expiresAt: row.expiresAt, history }]);
    return true;
  }

  *add(tbl: string, path: Path, amount: number): Step<number> {
    const parsed = parsePath(path);
    if (typeof amount !== "number" || !Number.isFinite(amount)) {
      throw new CubbyError("INVALID_VALUE", `Cannot add to "${parsed.text}": the amount must be a real number.`);
    }
    return yield* this.#update(tbl, parsed, (current = 0) => {
      if (typeof current !== "number") {
        throw new CubbyError("TYPE_MISMATCH", `Cannot add to "${parsed.text}": it does not hold a number. Use set() to replace it.`);
      }
      return current + amount;
    });
  }

  *sub(tbl: string, path: Path, amount: number): Step<number> {
    // Checked here, because a minus sign would turn "5" into a number.
    if (typeof amount !== "number") throw new CubbyError("INVALID_VALUE", `Cannot subtract from "${parsePath(path).text}": the amount must be a real number.`);
    return yield* this.add(tbl, path, -amount);
  }

  *push(tbl: string, path: Path, value: unknown): Step<unknown[]> {
    const parsed = parsePath(path);
    const item: unknown = JSON.parse(encode(value, parsed.text, this.options.maxValueBytes));
    return yield* this.#update(tbl, parsed, (current = []) => [...asList(current, parsed.text, "push to"), item]);
  }

  *pull(tbl: string, path: Path, value: unknown): Step<unknown[]> {
    const parsed = parsePath(path);
    const item: unknown = JSON.parse(encode(value, parsed.text, this.options.maxValueBytes));
    const current = yield* this.get(tbl, path);
    if (current === undefined) return [];
    const list = asList(current, parsed.text, "pull from");
    const kept = list.filter((other) => !isDeepStrictEqual(other, item));
    if (kept.length < list.length) yield* this.#update(tbl, parsed, () => kept);
    return kept;
  }

  *#update<T>(tbl: string, parsed: ParsedPath, change: (current: unknown) => T, history?: boolean): Step<T> {
    const row = yield* this.read(tbl, parsed.key);
    const root: unknown = row && JSON.parse(row.value);
    const next = change(readAt(root, parsed.rest));
    const value = encode(writeAt(root, parsed, next), parsed.key, this.options.maxValueBytes);
    yield* this.write([{ tbl, key: parsed.key, value, expiresAt: row?.expiresAt ?? null, history }]);
    return next;
  }

  *update(tbl: string, path: Path, change: (current: unknown) => unknown): Step<unknown> {
    return yield* this.#update(tbl, parsePath(path), change);
  }

  *clear(tbl: string): Step<number> {
    for (let removed = 0; ; ) {
      const rows = yield* select<{ key: string }>(`SELECT "key" FROM cubby_entries WHERE tbl = ? LIMIT ${BATCH_ROWS}`, tbl);
      if (rows.length === 0) return removed;
      yield* this.write(rows.map(({ key }) => ({ tbl, key, value: null, expiresAt: null })));
      removed += rows.length;
    }
  }

  /** Counts one use of `key`, unless the current period is full. */
  *limit(tbl: string, key: string, { max, per }: LimitOptions): Step<LimitResult> {
    checkName(key, "Key");
    if (!Number.isSafeInteger(max) || max < 1) throw new CubbyError("INVALID_VALUE", "limit() needs a max that is a whole number from 1 up.");
    const end = expiry(per);
    const row = yield* this.read(tbl, key);
    const used: unknown = row ? JSON.parse(row.value) : 0;
    // Never count on top of the caller's own data.
    if (typeof used !== "number" || (row && row.expiresAt === null)) {
      throw new CubbyError("TYPE_MISMATCH", `Cannot limit "${key}": that key holds other data. Use a table of its own, such as db.table("limits").`);
    }
    const expiresAt = row?.expiresAt ?? end;
    const allowed = used < max;
    if (allowed) yield* this.write([{ tbl, key, value: String(used + 1), expiresAt, history: false }]);
    return { allowed, remaining: Math.max(0, max - used - 1), resetIn: Math.max(0, expiresAt - Date.now()) };
  }

  *expire(tbl: string, key: string, ttl: number | null): Step<boolean> {
    checkName(key, "Key");
    const expiresAt = ttl === null ? null : expiry(ttl);
    const row = yield* this.read(tbl, key);
    if (!row) return false;
    yield* this.write([{ tbl, key, value: row.value, expiresAt }]);
    return true;
  }

  *ttl(tbl: string, key: string): Step<number | null | undefined> {
    checkName(key, "Key");
    const row = yield* this.read(tbl, key);
    return row && (row.expiresAt === null ? null : Math.max(0, row.expiresAt - Date.now()));
  }

  *list(tbl: string, options: ListOptions = {}): Step<{ entries: { key: string; value: unknown }[]; cursor: string | undefined }> {
    const { limit = 100, where, prefix, cursor, sort, desc = false } = options;
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new CubbyError("INVALID_VALUE", "list() needs a limit that is a whole number from 1 up.");
    }
    const test = where && compileWhere(where);
    const narrow = yield* this.#narrow(tbl, where);
    if (sort !== undefined) return yield* this.#sorted(tbl, { sort, desc, limit, prefix, cursor, test, narrow });
    if (desc) throw new CubbyError("INVALID_VALUE", "desc needs a field to sort by, such as sort: \"balance\".");
    const page = yield* this.#scan(tbl, { limit, prefix, cursor, narrow, tryFirst: where && !conditionsOf(where).some(({ name }) => name === "eq"), test: test && ((row) => test(JSON.parse(row.value))) });
    return { entries: page.entries.map(({ key, value }) => ({ key, value: JSON.parse(value) as unknown })), cursor: page.cursor };
  }

  *count(tbl: string, { prefix, where }: CountOptions = {}): Step<number> {
    if (!where) {
      const range = prefixRange(prefix);
      const [row] = yield* select<{ n: number }>(`SELECT count(*) AS n FROM cubby_entries WHERE tbl = ? AND ${ALIVE}${range ? ` AND ${range[0]}` : ""}`, tbl, Date.now(), ...((range?.slice(1) ?? []) as Param[]));
      return row!.n;
    }
    const test = compileWhere(where);
    const narrow = yield* this.#narrow(tbl, where);
    let n = 0;
    let cursor: string | undefined;
    do {
      const page = yield* this.#scan(tbl, { limit: SCAN_ROWS, prefix, cursor, narrow, test: (row) => test(JSON.parse(row.value)) });
      n += page.entries.length;
      cursor = page.cursor;
    } while (cursor !== undefined);
    return n;
  }

  /** One page ordered by a field. Reads the whole table, unless the field has an index. */
  *#sorted(
    tbl: string,
    options: { sort: string | true; desc: boolean; limit: number; prefix: string | undefined; cursor: string | undefined; test: ((value: unknown) => boolean) | undefined; narrow: Sql[] },
  ): Step<{ entries: { key: string; value: unknown }[]; cursor: string | undefined }> {
    const { sort, desc, limit, prefix, test, narrow } = options;
    const parts = sort === true ? [] : fieldParts(sort);
    const after = options.cursor === undefined ? undefined : readSortCursor(options.cursor);
    const compare = (a: SortKey, b: SortKey) => (desc ? compareSort(b, a) : compareSort(a, b));
    const found: (SortKey & { value: unknown })[] = [];
    const add = (row: Row) => {
      const value: unknown = JSON.parse(row.value);
      const by = readAt(value, parts);
      if ((typeof by !== "number" && typeof by !== "string") || (test && !test(value))) return;
      const item = { by, key: row.key, value };
      if (!after || compare(item, after) > 0) found.push(item);
    };
    const finish = () => {
      const page = found.sort(compare).slice(0, limit);
      const last = page.at(-1);
      return { entries: page.map(({ key, value }) => ({ key, value })), cursor: last && found.length > limit ? JSON.stringify([last.by, last.key]) : undefined };
    };

    const index = (yield* this.#indexes()).find((other) => other.tbl === tbl && other.field === sort);
    if (index) {
      const [sign, order] = desc ? ["<", "DESC"] : [">", "ASC"];
      const size = Math.max(test ? SCAN_ROWS : 0, limit + 1);
      const range = prefixRange(prefix);
      for (const column of desc ? (["str", "num"] as const) : (["num", "str"] as const)) {
        // Where to go on from. Without a key, at the first row with this value.
        let from: { at: number | string; key?: string } | undefined;
        if (after) {
          const inText = typeof after.by === "string";
          if (inText === (column === "num")) {
            // The cursor is in the other column: either this one is done, or it has not begun.
            if (inText !== desc) continue;
          } else if (typeof after.by === "string") {
            const at = indexText(after.by);
            from = isCut(at) ? { at } : { at, key: after.key };
          } else from = { at: after.by, key: after.key };
        }
        for (;;) {
          // Fixed values are in the text column too, but are not sorted.
          const conditions: Sql[] = [[column === "num" ? "idx = ? AND num IS NOT NULL" : "idx = ? AND str >= 's' AND str < 't'", index.id], ...narrow];
          if (from?.key !== undefined) conditions.push([`(${column} ${sign} ? OR (${column} = ? AND "key" ${sign} ?))`, from.at, from.at, from.key]);
          else if (from) conditions.push([`${column} ${sign}= ?`, from.at]);
          if (range) conditions.push(range);
          const ids = yield* select<{ key: string; at: number | string }>(
            `SELECT "key", ${column} AS at FROM cubby_index_rows WHERE ${conditions.map(([sql]) => sql).join(" AND ")} ORDER BY ${column} ${order}, "key" ${order} LIMIT ${size}`,
            ...conditions.flatMap(([, ...params]) => params as Param[]),
          );
          // Leaves out entries that have expired but are not deleted yet.
          for (const row of (yield* this.find(ids.map(({ key }) => ({ tbl, key })))).values()) add(row);
          if (ids.length < size) break;
          from = ids.at(-1)!;
          // Long texts that begin the same are in key order here, so the last of them may still be out of place.
          const cut = typeof from.at === "string" && isCut(from.at) ? from.at : undefined;
          const sure = cut === undefined ? found.length : found.filter(({ by }) => typeof by === "number" || indexText(by) !== cut).length;
          if (sure > limit) return finish();
        }
        if (found.length > limit) break;
      }
      return finish();
    }

    let cursor: string | undefined;
    do {
      const page = yield* this.#scan(tbl, { limit: SCAN_ROWS, prefix, cursor, narrow });
      page.entries.forEach(add);
      // Keep only what can still be on this page.
      if (found.length > limit + 10_000) found.sort(compare).length = limit + 1;
      cursor = page.cursor;
    } while (cursor !== undefined);
    return finish();
  }

  /**
   * One page in key order. `test` runs here rather than in SQL, because the
   * database cannot look inside encrypted values.
   * A filter reads rows until the page is full, unless an index narrows it down.
   * With `tryFirst`, that starts after one batch: an index is slower than reading if most rows match.
   */
  *#scan(
    tbl: string,
    options: { limit: number; prefix?: string | undefined; cursor?: string | undefined; narrow?: Sql[]; tryFirst?: boolean | undefined; test?: ((row: Row) => boolean) | undefined; previews?: boolean },
  ): Step<{ entries: Row[]; cursor: string | undefined }> {
    const { limit, prefix, narrow = [], tryFirst = false, test, previews } = options;
    let { cursor } = options;
    const entries: Row[] = [];
    const size = test ? Math.max(SCAN_ROWS, limit + 1) : limit + 1;
    const value = previews && !test && !this.#cipher ? `substr(value, 1, ${PREVIEW_LENGTH})` : "value";
    for (let first = true; ; first = false) {
      const conditions = ["tbl = ?", ALIVE];
      const params: Param[] = [tbl, Date.now()];
      if (cursor !== undefined) {
        conditions.push('"key" > ?');
        params.push(cursor);
      }
      const range = prefixRange(prefix);
      for (const [sql, ...values] of [...(range ? [range] : []), ...(first && tryFirst ? [] : narrow)]) {
        conditions.push(sql);
        params.push(...values);
      }
      const rows = yield* select<Row>(`SELECT ${COLUMNS(value)} FROM cubby_entries WHERE ${conditions.join(" AND ")} ORDER BY "key" LIMIT ${size}`, ...params);
      for (const raw of rows) {
        const row = this.#open(raw);
        if (test && !test(row)) continue;
        if (entries.length === limit) return { entries, cursor: entries.at(-1)!.key };
        entries.push(row);
      }
      if (rows.length < size) return { entries, cursor: undefined };
      cursor = rows.at(-1)!.key;
    }
  }

  *history(tbl: string, key: string): Step<HistoryItem[]> {
    checkName(key, "Key");
    const rows = yield* select<{ key: string; version: number; value: string; savedAt: number; replacedAt: number }>(
      `SELECT "key", version, value, saved_at AS "savedAt", replaced_at AS "replacedAt"
       FROM cubby_history WHERE tbl = ? AND "key" = ?
         AND NOT EXISTS (SELECT 1 FROM cubby_entries WHERE tbl = ? AND "key" = ? AND expires_at <= ?)
       ORDER BY version DESC`,
      tbl,
      key,
      // An expired entry stays until the next write, but its history must not be seen.
      tbl,
      key,
      Date.now(),
    );
    return rows.map((row) => {
      const { version, value, savedAt, replacedAt } = this.#open(row);
      return { version, value: JSON.parse(value) as unknown, savedAt, replacedAt };
    });
  }

  /**
   * Brings back an earlier version, or the latest one. The value it replaces goes into history.
   * A deleted key gets back the expiry it had, and stays gone if that has passed.
   */
  *restore(tbl: string, key: string, version?: number): Step<boolean> {
    const items = yield* this.history(tbl, key);
    const item = version === undefined ? items[0] : items.find((other) => other.version === version);
    if (!item) return false;
    let last: { expiresAt: number | null } | undefined = yield* this.read(tbl, key);
    if (!last) {
      [last] = yield* select<{ expiresAt: number | null }>(
        'SELECT expires_at AS "expiresAt" FROM cubby_history WHERE tbl = ? AND "key" = ? ORDER BY version DESC LIMIT 1',
        tbl,
        key,
      );
    }
    const expiresAt = last?.expiresAt ?? null;
    if (expiresAt !== null && expiresAt <= Date.now()) return false;
    yield* this.write([{ tbl, key, value: JSON.stringify(item.value), expiresAt }]);
    return true;
  }

  *clearHistory(tbl: string, key: string): Step<void> {
    checkName(key, "Key");
    yield* run('DELETE FROM cubby_history WHERE tbl = ? AND "key" = ?', tbl, key);
  }

  // Tables

  *tables(): Step<{ name: string; count: number }[]> {
    return yield* select(
      `SELECT name, (SELECT count(*) FROM cubby_entries WHERE tbl = cubby_tables.name AND ${ALIVE}) AS count FROM cubby_tables ORDER BY name`,
      Date.now(),
    );
  }

  *hasTable(name: string): Step<boolean> {
    return (yield* select("SELECT name FROM cubby_tables WHERE name = ?", name)).length > 0;
  }

  *createTable(name: string): Step<void> {
    yield* this.#nextVersions(1);
    yield* run("INSERT INTO cubby_tables (name, created_at) VALUES (?, ?)", name, Date.now());
  }

  *renameTable(from: string, to: string): Step<void> {
    const version = yield* this.#markDeleted(from);
    yield* run("DELETE FROM cubby_deletions WHERE tbl = ?", to);
    yield* run("UPDATE cubby_tables SET name = ? WHERE name = ?", to, from);
    yield* run("UPDATE cubby_entries SET version = ? WHERE tbl = ?", version, to);
  }

  *dropTable(name: string): Step<void> {
    yield* this.#markDeleted(name);
    yield* run("DELETE FROM cubby_tables WHERE name = ?", name);
  }

  /** Tells sync that every entry has left this table. */
  *#markDeleted(tbl: string): Step<number> {
    const version = yield* this.#nextVersions(1);
    yield* run(`INSERT INTO cubby_deletions (tbl, "key", version, deleted_at) SELECT tbl, "key", ${version}, ${Date.now()} FROM cubby_entries WHERE tbl = ?`, tbl);
    return version;
  }

  *search(tbl: string, { q = "", inValues = false, where, limit, cursor }: SearchOptions) {
    const matches = where && compileWhere(where);
    const narrow = yield* this.#narrow(tbl, where);
    let find: ((row: Row) => boolean) | undefined;
    if (q && inValues && this.#cipher) {
      const text = q.toLowerCase();
      find = (row) => row.key.toLowerCase().includes(text) || row.value.toLowerCase().includes(text);
    } else if (q) {
      const pattern = `%${q.replace(/[!%_]/g, "!$&")}%`;
      const key = this.dialect === "mysql" ? 'CONVERT("key" USING utf8mb4)' : '"key"';
      const test = (column: string) => `LOWER(${column}) LIKE LOWER(?) ESCAPE '!'`;
      narrow.push(inValues ? [`(${test(key)} OR ${test("value")})`, pattern, pattern] : [test(key), pattern]);
    }
    const test = (find || matches) && ((row: Row) => (!find || find(row)) && (!matches || matches(JSON.parse(row.value))));
    const page = yield* this.#scan(tbl, { limit, cursor, narrow, test, previews: true });
    return {
      entries: page.entries.map(({ key, value, updatedAt, expiresAt }) => ({ key, preview: value.slice(0, PREVIEW_LENGTH), type: typeOf(value), updatedAt, expiresAt })),
      cursor: page.cursor,
    };
  }

  // Export, import and sync

  /** ponytail: holds the whole database in memory; stream it if databases reach hundreds of MB. */
  *export(): Step<ExportData> {
    const tables = new Map<string, ExportData["tables"][number]["entries"]>();
    for (const { name } of yield* this.tables()) tables.set(name, []);
    const rows = yield* select<Row>(`SELECT ${COLUMNS()} FROM cubby_entries WHERE ${ALIVE} ORDER BY tbl, "key"`, Date.now());
    for (const row of rows) {
      const { tbl, key, value, expiresAt } = this.#open(row);
      tables.get(tbl)!.push({ key, value: JSON.parse(value), ...(expiresAt !== null && { expiresAt }) });
    }
    return { format: "cubbydb", version: 1, tables: [...tables].map(([name, entries]) => ({ name, entries })) };
  }

  *import(data: ExportData, { existing = "replace", preview = false }: ImportOptions = {}): Step<ImportResult> {
    if (existing !== "replace" && existing !== "skip") throw new CubbyError("INVALID_VALUE", 'existing must be "replace" or "skip".');
    const incoming = new Map<string, Change>();
    for (const change of parseExport(data, this.options.maxValueBytes)) incoming.set(idText(change), change);
    const result = { added: 0, replaced: 0, skipped: 0, unchanged: 0 };
    for (const batch of batches([...incoming.values()])) {
      const found = yield* this.find(batch);
      const changes = batch.filter((change) => {
        const row = found.get(idText(change));
        const outcome =
          !row ? "added"
          : row.expiresAt === change.expiresAt && isDeepStrictEqual(JSON.parse(row.value), JSON.parse(change.value!)) ? "unchanged"
          : existing === "skip" ? "skipped"
          : "replaced";
        result[outcome]++;
        return outcome === "added" || outcome === "replaced";
      });
      if (!preview && changes.length > 0) yield* this.write(changes);
    }
    // Tables without entries.
    for (const name of preview ? [] : new Set(data.tables.map((table) => table.name))) {
      if (!(yield* this.hasTable(name))) yield* this.createTable(name);
    }
    return result;
  }

  /** Everything that changed after `since`, and the version this describes. */
  *changes(since: number): Step<{ version: number; changes: Map<string, StoredChange> }> {
    const version = yield* this.version();
    const rows = yield* select<Row>(`SELECT ${COLUMNS()} FROM cubby_entries WHERE version > ? AND ${ALIVE}`, since, Date.now());
    const deletions = yield* select<Id & { updatedAt: number; version: number }>('SELECT tbl, "key", version, deleted_at AS "updatedAt" FROM cubby_deletions WHERE version > ?', since);
    const changes = new Map<string, StoredChange>();
    for (const row of rows) changes.set(idText(row), this.#open(row));
    for (const row of deletions) changes.set(idText(row), { ...row, value: null, expiresAt: null });
    return { version, changes };
  }

  /** Which entries there are, without their values. */
  *ids(): Step<(Id & { version: number; updatedAt: number })[]> {
    return yield* select(`SELECT tbl, "key", version, updated_at AS "updatedAt" FROM cubby_entries WHERE ${ALIVE}`, Date.now());
  }

  /** Deletes the entries `isKnown` picks that are missing from `others`, the ids on the other side of a sync. */
  *deleteMissing(others: Set<string>, isKnown: (version: number) => boolean): Step<number> {
    const gone = (yield* this.ids()).filter((id) => isKnown(id.version) && !others.has(idText(id)));
    // Nobody knows when it was deleted. Dated by the last write, a later change on a third device still wins.
    yield* this.write(gone.map(({ tbl, key, updatedAt }) => ({ tbl, key, value: null, expiresAt: null, updatedAt })));
    return gone.length;
  }

  /** Writes changes from the other side of a sync, leaving out those already here. Returns how many were new. */
  *receive(changes: StoredChange[], unlessChangedAfter = Infinity): Step<number> {
    const found = yield* this.find(changes);
    // Only a local write made during the sync can be newer; the next sync sends it.
    const busy = unlessChangedAfter === Infinity ? new Map<string, StoredChange>() : (yield* this.changes(unlessChangedAfter)).changes;
    const fresh = changes.filter((change) => {
      const row = found.get(idText(change));
      // A key that expired during the sync is not newer: it is dated by its last write.
      if ((busy.get(idText(change))?.updatedAt ?? -1) >= change.updatedAt) return false;
      if (change.value === null) return row !== undefined;
      return !(row && row.updatedAt === change.updatedAt && row.value === change.value && row.expiresAt === change.expiresAt);
    });
    yield* this.write(fresh.map(({ tbl, key, value, expiresAt, updatedAt }) => ({ tbl, key, value, expiresAt, updatedAt })));
    return fresh.length;
  }

  // Studio accounts

  *users(): Step<User[]> {
    return yield* select("SELECT name, role, password FROM cubby_users ORDER BY name");
  }

  *user(name: string): Step<User | undefined> {
    return (yield* select<User>("SELECT name, role, password FROM cubby_users WHERE name = ?", name))[0];
  }

  *saveUser({ name, role, password }: User): Step<void> {
    yield* this.removeUser(name);
    yield* run("INSERT INTO cubby_users (name, role, password, created_at) VALUES (?, ?, ?, ?)", name, role, password, Date.now());
  }

  *removeUser(name: string): Step<boolean> {
    return (yield* run("DELETE FROM cubby_users WHERE name = ?", name)) > 0;
  }
}

function expiry(ttl: number): number {
  if (typeof ttl !== "number" || !(ttl > 0) || !Number.isSafeInteger(Date.now() + Math.ceil(ttl))) {
    throw new CubbyError("INVALID_VALUE", "A ttl must be a positive number of milliseconds.");
  }
  return Date.now() + Math.ceil(ttl);
}

/** U+10FFFF sorts after every real character, so this is a pure index range. */
function prefixRange(prefix: string | undefined): Sql | undefined {
  return prefix ? ['"key" >= ? AND "key" < ?', prefix, `${prefix}\u{10FFFF}\u{10FFFF}`] : undefined;
}

function readSortCursor(cursor: string): SortKey {
  try {
    const [by, key] = JSON.parse(cursor) as unknown[];
    if ((typeof by === "number" || typeof by === "string") && typeof key === "string") return { by, key };
  } catch {
    // Reported below.
  }
  throw new CubbyError("INVALID_VALUE", "This cursor is not from a sorted list. Pass the cursor of the previous page, with the same sort.");
}

function asList(value: unknown, path: string, action: string): unknown[] {
  if (Array.isArray(value)) return value;
  throw new CubbyError("TYPE_MISMATCH", `Cannot ${action} "${path}": it does not hold a list. Use set() to replace it.`);
}

/** Reads the type from the first character of JSON text. */
function typeOf(json: string): string {
  const types: Record<string, string> = { "{": "object", "[": "list", '"': "string", t: "boolean", f: "boolean", n: "null" };
  return types[json[0]!] ?? "number";
}

function parseExport(data: ExportData, maxBytes: number): Change[] {
  if (data?.format !== "cubbydb" || !Array.isArray(data.tables)) {
    throw new CubbyError("INVALID_VALUE", "This is not a CubbyDB export.");
  }
  if (data.version !== 1) throw new CubbyError("NEWER_SCHEMA", "This export was made by a newer CubbyDB. Run: npm i cubbydb@latest");
  return data.tables.flatMap((table) => {
    checkName(table?.name, "Table name");
    if (!Array.isArray(table.entries)) throw new CubbyError("INVALID_VALUE", `Table "${table.name}" has no list of entries.`);
    return table.entries.map((entry) => {
      checkName(entry?.key, "Key");
      const { key, value, expiresAt = null } = entry;
      if (expiresAt !== null && !Number.isSafeInteger(expiresAt)) throw new CubbyError("INVALID_VALUE", `"${key}" has an invalid expiresAt.`);
      return { tbl: table.name, key, value: encode(value, key, maxBytes), expiresAt };
    }).filter(({ expiresAt }) => expiresAt === null || expiresAt > Date.now());
  });
}
