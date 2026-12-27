import { CubbyError } from "./errors.js";
import type { ExportData } from "./engine.js";
import { Sqlite } from "./sqlite.js";

/** Reads a quick.db SQLite file, version 7 or newer, without changing it. Its default table becomes `main`. */
export function readQuickDb(path: string): ExportData {
  const db = new Sqlite(path, true);
  try {
    const read = <T>(sql: string) => db.execute({ sql, params: [] }).rows as T[];
    const tables = read<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table'
       AND (SELECT count(*) FROM pragma_table_info(sqlite_master.name) WHERE lower(name) IN ('id', 'json')) = 2`,
    );
    if (tables.length === 0) throw new CubbyError("DATABASE_ERROR", `${path} is not a quick.db database.`);
    return {
      format: "cubbydb",
      version: 1,
      tables: tables.map(({ name }) => ({
        name: name === "json" ? "main" : name,
        entries: read<{ key: string; json: string }>(`SELECT ID AS key, json FROM "${name.replaceAll('"', '""')}" WHERE json IS NOT NULL`).map(({ key, json }) => {
          try {
            return { key, value: JSON.parse(json) as unknown };
          } catch (cause) {
            throw new CubbyError("INVALID_VALUE", `"${key}" in quick.db table "${name}" is not valid JSON.`, { cause });
          }
        }),
      })),
    };
  } finally {
    db.close();
  }
}
