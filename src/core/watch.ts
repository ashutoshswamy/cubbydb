import { isDeepStrictEqual } from "node:util";
import type { Backend } from "./backend.js";
import type { StoredChange } from "./engine.js";
import { CubbyError } from "./errors.js";
import { parsePath, readAt, type Path } from "./path.js";

export interface WatchedChange<T = unknown> {
  key: string;
  /** `undefined` if the entry was deleted. */
  value: T | undefined;
}

interface Listener {
  /** The latest change it has been told about. */
  seen: number;
  notify(change: StoredChange): void;
}

const LOCAL_MS = 200;
const REMOTE_MS = 1000;

/** Asks the database for its change number now and then, which also notices other processes. */
export class Watcher {
  #backend: Backend;
  #listeners = new Set<Listener>();
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor(backend: Backend) {
    this.#backend = backend;
  }

  async table(tbl: string, listener: (change: WatchedChange) => void): Promise<() => void> {
    checkListener(listener);
    return this.#add(await this.#version(), (change) => {
      if (change.tbl === tbl) listener({ key: change.key, value: parse(change) });
    });
  }

  async path(tbl: string, path: Path, listener: (value: unknown) => void): Promise<() => void> {
    checkListener(listener);
    const { key, rest } = parsePath(path);
    // The number first: a change between the two is then looked at again, not missed.
    const seen = await this.#version();
    let last = await this.#backend.read(this.#backend.engine.get(tbl, path));
    return this.#add(seen, (change) => {
      if (change.tbl !== tbl || change.key !== key) return;
      const value = readAt(parse(change), rest);
      if (isDeepStrictEqual(value, last)) return;
      last = value;
      // A copy, so that a listener changing it cannot hide the next change.
      listener(structuredClone(value));
    });
  }

  stop(): void {
    this.#stopped = true;
    this.#listeners.clear();
    clearTimeout(this.#timer);
  }

  #version(): Promise<number> {
    return this.#backend.read(this.#backend.engine.version());
  }

  #add(seen: number, notify: Listener["notify"]): () => void {
    if (this.#stopped) throw new CubbyError("CLOSED", "This database is closed.");
    const listener = { seen, notify };
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) this.#schedule();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) clearTimeout(this.#timer);
    };
  }

  #schedule(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.#poll(), this.#backend.engine.dialect === "sqlite" ? LOCAL_MS : REMOTE_MS);
  }

  async #poll(): Promise<void> {
    try {
      const since = Math.min(...[...this.#listeners].map(({ seen }) => seen));
      // The cheap question first; most of the time nothing has changed.
      if ((await this.#version()) !== since) {
        const { version, changes } = await this.#backend.snapshot(this.#backend.engine.changes(since));
        const ordered = [...changes.values()].sort((a, b) => a.version - b.version);
        for (const listener of this.#listeners) {
          for (const change of ordered) {
            // On its own, so an error in one listener is reported by Node.js and does not stop the others.
            if (change.version > listener.seen) queueMicrotask(() => this.#listeners.has(listener) && listener.notify(change));
          }
          listener.seen = version;
        }
      }
    } catch {
      // A database that is busy or briefly offline is simply asked again.
    }
    if (this.#listeners.size > 0) this.#schedule();
  }
}

const parse = ({ value }: StoredChange): unknown => (value === null ? undefined : JSON.parse(value));

function checkListener(listener: unknown): void {
  if (typeof listener !== "function") throw new CubbyError("INVALID_VALUE", "watch() needs a function to call.");
}
