import type { Dialect } from "./engine.js";

export const SCHEMA_VERSION = 4;

const TYPES = {
  sqlite: { name: "TEXT", key: "TEXT", text: "TEXT", int: "INTEGER", real: "REAL", end: "" },
  // "C" sorts by bytes, as SQLite does.
  postgres: { name: 'TEXT COLLATE "C"', key: 'TEXT COLLATE "C"', text: "TEXT", int: "BIGINT", real: "DOUBLE PRECISION", end: "" },
  // Text columns would treat "a" and "a " as the same key, and byte order must match SQLite.
  mysql: { name: "VARBINARY(512)", key: "VARBINARY(2048)", text: "LONGTEXT", int: "BIGINT", real: "DOUBLE", end: "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4" },
};

/** Everything added to the original three tables. */
function additions(dialect: Dialect): string[] {
  const { name, key, text, int, end } = TYPES[dialect];
  const without = dialect === "sqlite" ? "WITHOUT ROWID" : end;
  return [
    // Values that were replaced or deleted. The current value lives in cubby_entries.
    `CREATE TABLE IF NOT EXISTS cubby_history (
      tbl ${name} NOT NULL,
      "key" ${key} NOT NULL,
      version ${int} NOT NULL,
      value ${text} NOT NULL,
      saved_at ${int} NOT NULL,
      replaced_at ${int} NOT NULL,
      expires_at ${int},
      PRIMARY KEY (tbl, "key", version),
      FOREIGN KEY (tbl) REFERENCES cubby_tables(name) ON UPDATE CASCADE ON DELETE CASCADE
    ) ${without}`,
    // Lets sync tell "deleted here" from "never seen here".
    `CREATE TABLE IF NOT EXISTS cubby_deletions (
      tbl ${name} NOT NULL,
      "key" ${key} NOT NULL,
      version ${int} NOT NULL,
      deleted_at ${int} NOT NULL,
      PRIMARY KEY (tbl, "key")
    ) ${without}`,
    `CREATE TABLE IF NOT EXISTS cubby_meta (name ${name} PRIMARY KEY, value ${text} NOT NULL) ${end}`,
    `CREATE TABLE IF NOT EXISTS cubby_users (
      name ${name} PRIMARY KEY,
      role ${text} NOT NULL,
      password ${text} NOT NULL,
      created_at ${int} NOT NULL
    ) ${end}`,
  ];
}

/** The fields a table is indexed by, and the value of each such field in each entry. */
function indexTables(dialect: Dialect): string[] {
  const { name, key, int, real, end } = TYPES[dialect];
  return [
    `CREATE TABLE IF NOT EXISTS cubby_indexes (
      id ${int} PRIMARY KEY,
      tbl ${name} NOT NULL,
      field ${name} NOT NULL,
      UNIQUE (tbl, field),
      FOREIGN KEY (tbl) REFERENCES cubby_tables(name) ON UPDATE CASCADE ON DELETE CASCADE
    ) ${end}`,
    // One of num and str is set.
    `CREATE TABLE IF NOT EXISTS cubby_index_rows (
      tbl ${name} NOT NULL,
      "key" ${key} NOT NULL,
      idx ${int} NOT NULL,
      num ${real},
      str ${name},
      PRIMARY KEY (tbl, "key", idx),
      ${dialect === "mysql" ? 'INDEX cubby_index_num (idx, num, "key"), INDEX cubby_index_str (idx, str),' : ""}
      FOREIGN KEY (tbl, "key") REFERENCES cubby_entries(tbl, "key") ON UPDATE CASCADE ON DELETE CASCADE,
      FOREIGN KEY (idx) REFERENCES cubby_indexes(id) ON DELETE CASCADE
    ) ${dialect === "sqlite" ? "WITHOUT ROWID" : end}`,
    ...(dialect === "mysql" ? [] : [
      'CREATE INDEX IF NOT EXISTS cubby_index_num ON cubby_index_rows (idx, num, "key")',
      "CREATE INDEX IF NOT EXISTS cubby_index_str ON cubby_index_rows (idx, str)",
    ]),
  ];
}

/** The statements that take a database from `from` to the current version. */
export function migrations(dialect: Dialect, from: number): string[] {
  const { name, key, text, int, end } = TYPES[dialect];
  if (from === 3) return indexTables(dialect);
  if (from === 2) return [`ALTER TABLE cubby_history ADD COLUMN expires_at ${int}`, ...indexTables(dialect)];
  const statements: string[] = [];
  if (from < 1) {
    statements.push(
      `CREATE TABLE IF NOT EXISTS cubby_tables (name ${name} PRIMARY KEY, created_at ${int} NOT NULL) ${end}`,
      `CREATE TABLE IF NOT EXISTS cubby_entries (
        tbl ${name} NOT NULL,
        "key" ${key} NOT NULL,
        value ${text} NOT NULL ${dialect === "sqlite" ? "CHECK (json_valid(value))" : ""},
        version ${int} NOT NULL,
        created_at ${int} NOT NULL,
        updated_at ${int} NOT NULL,
        ${dialect === "sqlite" ? "" : `expires_at ${int},
        ${dialect === "mysql" ? "INDEX cubby_entries_expiry (expires_at), INDEX cubby_entries_version (version)," : ""}`}
        PRIMARY KEY (tbl, "key"),
        FOREIGN KEY (tbl) REFERENCES cubby_tables(name) ON UPDATE CASCADE ON DELETE CASCADE
      ) ${dialect === "sqlite" ? "WITHOUT ROWID" : end}`,
      `CREATE TABLE IF NOT EXISTS cubby_counter (id ${int} PRIMARY KEY CHECK (id = 1), version ${int} NOT NULL) ${end}`,
      "INSERT INTO cubby_counter SELECT 1, 0 WHERE NOT EXISTS (SELECT 1 FROM cubby_counter)",
      `INSERT INTO cubby_tables SELECT 'main', ${Date.now()} WHERE NOT EXISTS (SELECT 1 FROM cubby_tables)`,
    );
  }
  if (dialect === "sqlite") statements.push("ALTER TABLE cubby_entries ADD COLUMN expires_at INTEGER");
  if (dialect !== "mysql") {
    statements.push(
      "CREATE INDEX IF NOT EXISTS cubby_entries_expiry ON cubby_entries (expires_at) WHERE expires_at IS NOT NULL",
      "CREATE INDEX IF NOT EXISTS cubby_entries_version ON cubby_entries (version)",
    );
  }
  statements.push(...additions(dialect), ...indexTables(dialect));
  return statements;
}
