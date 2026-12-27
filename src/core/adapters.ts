// Lets other libraries keep their data in a CubbyDB table. Neither library is
// loaded here: they are described only as far as they are used.
import type { Table } from "./index.js";

/** A store for Keyv: `new Keyv({ store: keyvStore(db.table("cache")) })`. Give it a table of its own. */
export function keyvStore(table: Table<any>) {
  const store = {
    // Keyv 5 only looks through stores that say they are one it knows.
    opts: { dialect: "sqlite" } as Record<string, unknown>,
    get: (key: string): Promise<any> => table.get([key]),
    // No history: caches change often, and nobody wants an old one back.
    async set(key: string, value: unknown, ttl?: number): Promise<boolean> {
      await table.set([key], value, { history: false, ...(ttl ? { ttl } : {}) });
      return true;
    },
    delete: (key: string): Promise<boolean> => table.delete([key], { history: false }),
    has: (key: string): Promise<boolean> => table.has([key]),
    async clear(): Promise<void> {
      // Keyv 5 sets this, and leaves it to the store to clear only those keys.
      const { namespace } = store as { namespace?: string };
      for await (const [key] of store.iterator(namespace)) await store.delete(key);
    },
    /** Every entry, or those of one of Keyv's namespaces. */
    async *iterator(namespace?: string): AsyncGenerator<[string, any]> {
      let cursor: string | undefined;
      do {
        const page = await table.list({ ...(namespace && { prefix: `${namespace}:` }), ...(cursor !== undefined && { cursor }) });
        for (const { key, value } of page.entries) yield [key, value];
        cursor = page.cursor;
      } while (cursor !== undefined);
    },
  };
  return store;
}

const DAY_MS = 24 * 60 * 60 * 1000;

type Done<T = void> = (error?: unknown, result?: T) => void;
interface SessionData {
  cookie: { expires?: Date | string | null | undefined; [name: string]: unknown };
}

/** A store for express-session: `session({ store: sessionStore(session, db.table("sessions")), … })`. */
export function sessionStore<Base extends new (...args: any[]) => object>(session: { Store: Base }, table: Table<any>): InstanceType<Base> {
  const timeLeft = ({ cookie }: SessionData) => (cookie?.expires ? new Date(cookie.expires).getTime() - Date.now() : DAY_MS);
  const answer = <T>(work: Promise<T>, done?: Done<T>) => {
    // On a later tick, so an error thrown by `done` is not taken for one of ours.
    work.then((result) => setImmediate(() => done?.(null, result)), (error: unknown) => setImmediate(() => done?.(error)));
  };
  // Without history, so that a session is really gone after signing out.
  const destroy = async (id: string) => void (await table.delete([id], { history: false }));

  class CubbyStore extends (session.Store as new () => object) {
    get(id: string, done: Done<unknown>): void {
      answer(table.get([id]), done);
    }
    set(id: string, data: SessionData, done?: Done): void {
      const ttl = timeLeft(data);
      answer(ttl > 0 ? table.set([id], JSON.parse(JSON.stringify(data)), { ttl, history: false }) : destroy(id), done);
    }
    destroy(id: string, done?: Done): void {
      answer(destroy(id), done);
    }
    /** The session was used but not changed: only its expiry moves. */
    touch(id: string, data: SessionData, done?: Done): void {
      const ttl = timeLeft(data);
      answer(ttl > 0 ? table.expire(id, ttl).then(() => {}) : destroy(id), done);
    }
    length(done: Done<number>): void {
      answer(table.count(), done);
    }
    clear(done?: Done): void {
      answer(keyvStore(table).clear(), done);
    }
  }
  return new CubbyStore() as InstanceType<Base>;
}
