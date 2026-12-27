import type { Pool, PoolConnection, ResultSetHeader } from "mysql2/promise";
import { CubbyError } from "./errors.js";
import { databaseError, loadDriver, type Driver } from "./remote.js";
import type { Query, Result } from "./steps.js";

const BUSY = ["ER_LOCK_WAIT_TIMEOUT", "ER_LOCK_DEADLOCK"];
const SESSION = [
  "SET SESSION sql_mode = 'ANSI_QUOTES,STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION', innodb_lock_wait_timeout = 5",
  "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ",
];
const LOCK = "cubbydb_setup";

export function connectMysql(url: string, connections: number): Driver {
  let pool: Promise<Pool> | undefined;
  const open = () =>
    (pool ??= loadDriver("mysql2", () => import("mysql2/promise")).then(({ createPool }) => {
      const created = createPool({ uri: url, connectionLimit: connections, charset: "utf8mb4", connectTimeout: 10_000 });
      // Queued before the first query on each new connection.
      created.pool.on("connection", (connection) => {
        for (const sql of SESSION) {
          connection.query(sql, (error) => error && connection.destroy());
        }
      });
      return created;
    }));

  async function query(target: Pool | PoolConnection, { sql, params }: Query): Promise<Result> {
    try {
      const [result] = await target.execute(sql, params);
      if (!Array.isArray(result)) return { rows: [], changes: (result as ResultSetHeader).affectedRows };
      return { rows: result.map(readText), changes: 0 };
    } catch (error) {
      throw databaseError(error, BUSY);
    }
  }

  async function connect(): Promise<PoolConnection> {
    const ready = await open();
    return ready.getConnection().catch((error: unknown) => {
      throw databaseError(error, BUSY);
    });
  }

  const driver: Driver = {
    dialect: "mysql",
    execute: async (q) => query(await open(), q),
    async transaction(kind, fn) {
      const connection = await connect();
      const command = async (sql: string) => {
        await connection.query(sql).catch((error: unknown) => {
          throw databaseError(error, BUSY);
        });
      };
      let broken = false;
      try {
        await command(kind === "snapshot" ? "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY" : "START TRANSACTION");
        const result = await fn((q) => query(connection, q));
        await command("COMMIT");
        return result;
      } catch (error) {
        await connection.query("ROLLBACK").catch(() => (broken = true));
        throw error;
      } finally {
        if (broken) connection.destroy();
        else connection.release();
      }
    },
    async setup(fn) {
      // MySQL commits after every CREATE TABLE, so a transaction cannot keep others out.
      const connection = await connect();
      const execute = (q: Query) => query(connection, q);
      try {
        const { rows } = await execute({ sql: `SELECT GET_LOCK('${LOCK}', 30) AS locked`, params: [] });
        if (!(rows[0] as { locked: number }).locked) throw new CubbyError("DATABASE_BUSY", "Another process is still setting up the database. Try again.");
        try {
          await fn(execute);
        } finally {
          await execute({ sql: `SELECT RELEASE_LOCK('${LOCK}')`, params: [] });
        }
      } finally {
        connection.release();
      }
    },
    async close() {
      // If the driver could not be loaded, there is nothing to close.
      const opened = await pool?.catch(() => undefined);
      await opened?.end();
    },
  };
  return driver;
}

/** Keys and names are stored as bytes. */
function readText(row: object): object {
  return Object.fromEntries(Object.entries(row).map(([name, value]) => [name, Buffer.isBuffer(value) ? value.toString() : value]));
}
