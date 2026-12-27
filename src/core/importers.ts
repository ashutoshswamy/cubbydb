import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { CubbyError } from "./errors.js";
import type { ExportData } from "./engine.js";
import { parseExact, roundedMessage } from "./json.js";
import { Sqlite } from "./sqlite.js";

type Tables = ExportData["tables"];
type Entry = Tables[number]["entries"][number];

export interface ReadImportOptions {
  /** The table for files that do not name one: JSON and CSV. Default: "main" */
  table?: string;
  /** The field or column that holds the key, for CSV files and lists of objects. Default: "id" */
  key?: string;
}

/**
 * Reads data for `import()` from a CubbyDB export, any other JSON (such as lowdb's), a CSV file,
 * or the SQLite file of quick.db, Enmap or Keyv. The file is not changed.
 */
export function readImport(path: string, { table = "main", key = "id" }: ReadImportOptions = {}): ExportData {
  if (isSqlite(path)) return readSqlite(path);
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  if (/\.csv$/i.test(path)) return wrap([{ name: table, entries: fromList(readCsv(text), key) }]);
  let parsed: ReturnType<typeof parseExact>;
  try {
    parsed = parseExact(text);
  } catch (cause) {
    throw new CubbyError("INVALID_VALUE", `${path} is not valid JSON: ${(cause as Error).message}`, { cause });
  }
  const { value, rounded } = parsed;
  if (rounded) throw new CubbyError("INVALID_VALUE", roundedMessage(rounded));
  if (typeof value !== "object" || value === null) throw new CubbyError("INVALID_VALUE", `${path} must hold an object or a list.`);
  if ("format" in value && value.format === "cubbydb") return value as ExportData;
  const entries = Array.isArray(value) ? fromList(value, key) : Object.entries(value).map(([name, item]): Entry => ({ key: name, value: item }));
  return wrap([{ name: table, entries }]);
}

/** Reads a quick.db SQLite file, version 7 or newer, without changing it. Its default table becomes `main`. */
export function readQuickDb(path: string): ExportData {
  return readSqlite(path, "quick.db");
}

const wrap = (tables: Tables): ExportData => ({ format: "cubbydb", version: 1, tables });

function isSqlite(path: string): boolean {
  const start = Buffer.alloc(15);
  const fd = openSync(path, "r");
  try {
    readSync(fd, start, 0, 15, 0);
  } finally {
    closeSync(fd);
  }
  return start.toString() === "SQLite format 3";
}

/** Uses one field of each object as its key. The field stays in the value. */
function fromList(items: unknown[], field: string): Entry[] {
  const seen = new Set<string>();
  return items.map((item, i) => {
    const id = typeof item === "object" && item !== null && Object.hasOwn(item, field) ? (item as Record<string, unknown>)[field] : undefined;
    if ((typeof id !== "string" && typeof id !== "number") || id === "") {
      throw new CubbyError("INVALID_VALUE", `Item ${i + 1} has no "${field}" to use as its key. Choose another field with the key option (--key).`);
    }
    const key = String(id);
    if (seen.has(key)) throw new CubbyError("INVALID_VALUE", `Item ${i + 1} has the same "${field}" as an earlier one: "${key}". Keys must be unique.`);
    seen.add(key);
    return { key, value: item };
  });
}

// CSV

/** Rows as objects named by the first line. A column becomes numbers or booleans only if every cell fits. */
function readCsv(text: string): Record<string, unknown>[] {
  const [names, ...rows] = splitCsv(text);
  if (!names) return [];
  if (new Set(names).size < names.length) throw new CubbyError("INVALID_VALUE", "Two columns of the CSV file have the same name.");
  const wrong = rows.findIndex((row) => row.length !== names.length);
  if (wrong >= 0) throw new CubbyError("INVALID_VALUE", `Row ${wrong + 1} of the CSV file has ${rows[wrong]!.length} cells, but there are ${names.length} columns.`);
  const readers = names.map((_, i) => {
    const cells = rows.map((row) => row[i]!).filter((cell) => cell !== "");
    // Not 007 or a Discord ID: those would change.
    if (cells.every((cell) => String(Number(cell)) === cell && Number.isFinite(Number(cell)) && (!Number.isInteger(Number(cell)) || Number.isSafeInteger(Number(cell))))) return Number;
    if (cells.every((cell) => cell === "true" || cell === "false")) return (cell: string) => cell === "true";
    return String;
  });
  // Empty cells are left out.
  return rows.map((row) => Object.fromEntries(row.flatMap((cell, i) => (cell === "" ? [] : [[names[i]!, readers[i]!(cell)]]))));
}

function splitCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  // A quoted or a plain cell, and what ends it.
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|\r|$)/y;
  while (cell.lastIndex < text.length || row.length > 0) {
    const at = cell.lastIndex;
    const match = cell.exec(text);
    if (!match) throw new CubbyError("INVALID_VALUE", `The CSV file has a misplaced quote in line ${text.slice(0, at).split("\n").length}.`);
    row.push(match[1]?.replaceAll('""', '"') ?? match[2]!);
    if (match[3] === ",") continue;
    // Blank lines hold nothing.
    if (row.length > 1 || match[0].trim() !== "") rows.push(row);
    row = [];
  }
  return rows;
}

// SQLite files of other libraries

interface Source {
  name: string;
  /** Columns that tell its tables apart, in lower case. */
  columns: string[];
  read(rows: Record<string, unknown>[], table: string): Tables;
}

const SOURCES: Source[] = [
  {
    name: "quick.db",
    columns: ["id", "json"],
    read: (rows, table) => [
      {
        name: table === "json" ? "main" : table,
        entries: rows.filter(({ json }) => json !== null).map(({ id, json }) => ({ key: id as string, value: parseValue(json, id, table) })),
      },
    ],
  },
  {
    // Before version 6, the namespace was the start of the key.
    name: "Keyv",
    columns: ["key", "value"],
    read(rows, table) {
      const tables = new Map<string, Entry[]>();
      for (const row of rows) {
        const [, start, end] = (row.namespace === undefined && /^([^:]+):(.+)$/s.exec(row.key as string)) || [undefined, row.namespace as string, row.key as string];
        const { value, expires } = parseValue(row.value, row.key, table) as { value?: unknown; expires?: number | null };
        if (value === undefined) continue;
        const name = start || "main";
        if (!tables.has(name)) tables.set(name, []);
        tables.get(name)!.push({ key: end!, value, ...(typeof expires === "number" && { expiresAt: expires }) });
      }
      return [...tables].map(([name, entries]) => ({ name, entries }));
    },
  },
  {
    name: "Enmap",
    columns: ["key", "value"],
    read(rows, table) {
      const values = rows.map(({ key, value }) => ({ key: key as string, value: parseValue(value, key, table) }));
      // Version 6 wraps every value with its type; older ones store plain JSON.
      const wrapped = values.every(({ value }) => isWrapped(value));
      return [{ name: table, entries: wrapped ? values.map(({ key, value }) => ({ key, value: unwrap(value as Wrapped, key) })) : values }];
    },
  },
];

function readSqlite(path: string, only?: string): ExportData {
  const db = new Sqlite(path, true);
  try {
    const read = <T>(sql: string) => db.execute({ sql, params: [] }).rows as T[];
    const found = read<{ name: string; columns: string }>(
      `SELECT name, (SELECT group_concat(lower(name)) FROM pragma_table_info(sqlite_master.name)) AS columns
       FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'internal::%' AND name NOT LIKE 'sqlite_%'`,
    ).map(({ name, columns }) => ({ name, columns: columns.split(",") }));
    if (found.some(({ name }) => name === "cubby_entries")) {
      throw new CubbyError("DATABASE_ERROR", `${path} is a CubbyDB file. Export it first: npx cubbydb export ${path} data.json`);
    }
    const tables: Tables = [];
    let known = false;
    for (const { name, columns } of found) {
      const matching = SOURCES.filter((source) => (!only || source.name === only) && source.columns.every((column) => columns.includes(column)));
      if (matching.length === 0) continue;
      known = true;
      const rows = read<Record<string, unknown>>(`SELECT * FROM "${name.replaceAll('"', '""')}"`).map((row) =>
        Object.fromEntries(Object.entries(row).map(([column, value]) => [column.toLowerCase(), value])),
      );
      // Keyv and Enmap have the same columns, but every Keyv value is an object with a value inside.
      const source = matching.length > 1 && !rows.every(({ value }) => /^\{"value":/.test(String(value))) ? matching[1]! : matching[0]!;
      tables.push(...source.read(rows, name));
    }
    if (!known) throw new CubbyError("DATABASE_ERROR", `${path} is not a ${only ?? "quick.db, Enmap or Keyv"} database.`);
    return wrap(tables);
  } finally {
    db.close();
  }
}

function parseValue(json: unknown, key: unknown, table: string): unknown {
  try {
    return JSON.parse(json as string) as unknown;
  } catch (cause) {
    throw new CubbyError("INVALID_VALUE", `"${key}" in table "${table}" is not valid JSON.`, { cause });
  }
}

/** A value as Enmap 6 stores it: `t` is the number of its type. */
type Wrapped = { t: number; v?: any };

const isWrapped = (value: unknown): value is Wrapped => typeof value === "object" && value !== null && "t" in value && Number.isInteger(value.t);

function unwrap({ t, v }: Wrapped, key: string): unknown {
  switch (t) {
    case 0: // object; undefined fields are left out
      return Object.fromEntries(Object.entries(v as Record<string, Wrapped>).flatMap(([name, item]) => (item.t === 7 ? [] : [[name, unwrap(item, key)]])));
    case 1: // string
    case 3: // boolean
    case 6: // date, as text
    case 8: // BigInt, as text
      return v;
    case 2: // number; NaN and Infinity are text, which import() refuses
      return Number(v);
    case 4: // list
    case 11: // Set
      return (v as Wrapped[]).map((item) => unwrap(item, key));
    case 5:
      return null;
    case 10: // Map
      return Object.fromEntries((v as [unknown, Wrapped][]).map(([name, item]) => [String(name), unwrap(item, key)]));
    default:
      throw new CubbyError("INVALID_VALUE", `"${key}" holds a value that is not JSON, such as undefined or a RegExp. Change it in Enmap first.`);
  }
}
