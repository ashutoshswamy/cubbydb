import type { Pool, PoolClient } from "pg";
import { databaseError, loadDriver, type Driver } from "./remote.js";
import type { Query, Result } from "./steps.js";

const BUSY = ["55P03", "40P01", "40001"];
const INT8 = 20;
const LIMITS = "SET LOCAL lock_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '30s'";
const BEGIN = {
  write: `BEGIN ISOLATION LEVEL READ COMMITTED; ${LIMITS}`,
  snapshot: "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
};

export function connectPostgres(url: string, connections: number): Driver {
  let pool: Promise<Pool> | undefined;
  const open = () =>
    (pool ??= loadDriver("pg", () => import("pg")).then(({ default: { Pool, types } }) => {
      const created = new Pool({
        connectionString: url,
        max: connections,
        connectionTimeoutMillis: 10_000,
        types: {
          // Our numbers all fit in a JavaScript number; pg returns BIGINT as text by default.
          getTypeParser: ((oid: number, format: "text") => (oid === INT8 ? Number : types.getTypeParser(oid, format))) as typeof types.getTypeParser,
        },
      });
      // Without a listener, a dropped idle connection would crash the process.
      created.on("error", () => {});
      return created;
    }));

  async function query(target: Pool | PoolClient, { sql, params }: Query): Promise<Result> {
    let n = 0;
    try {
      const { rows, rowCount } = await target.query(sql.replaceAll("?", () => `$${++n}`), params);
      return { rows, changes: rowCount ?? 0 };
    } catch (error) {
      throw databaseError(error, BUSY);
    }
  }

  async function connect(): Promise<PoolClient> {
    const ready = await open();
    return ready.connect().catch((error: unknown) => {
      throw databaseError(error, BUSY);
    });
  }

  const driver: Driver = {
    dialect: "postgres",
    execute: async (q) => query(await open(), q),
    async transaction(kind, fn) {
      const client = await connect();
      let broken: Error | undefined;
      // A connection can also die between two queries.
      const onError = (error: Error) => (broken = error);
      client.on("error", onError);
      try {
        await client.query(BEGIN[kind]);
        const result = await fn((q) => query(client, q));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch((failed: Error) => (broken = failed));
        throw databaseErrorOrOwn(error);
      } finally {
        client.off("error", onError);
        client.release(broken);
      }
    },
    setup: (fn) =>
      driver.transaction("write", async (execute) => {
        // Any fixed number: it only has to be the same in every process.
        await execute({ sql: "SELECT pg_advisory_xact_lock(7238420012)", params: [] });
        await fn(execute);
      }),
    async close() {
      // If the driver could not be loaded, there is nothing to close.
      const opened = await pool?.catch(() => undefined);
      await opened?.end();
    },
  };
  return driver;
}

/** Leaves errors thrown by the caller's own transaction code alone. */
function databaseErrorOrOwn(error: unknown): unknown {
  const isPg = typeof error === "object" && error !== null && "severity" in error;
  return isPg ? databaseError(error, BUSY) : error;
}
