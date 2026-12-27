import type { Backend } from "./backend.js";

export interface SyncResult {
  /** Changes sent to the server. */
  pushed: number;
  /** Changes received from it. */
  pulled: number;
}

/**
 * Exchanges everything that changed since the last sync. If both sides changed
 * a key, the later change wins and the other goes into history.
 *
 * Stopping at any point is safe: progress is saved last, and repeating a sync
 * leaves out what already arrived.
 */
export async function sync(local: Backend, remote: Backend): Promise<SyncResult> {
  const id = await remote.read(remote.engine.meta("id"));
  const name = `sync:${id}`;
  const saved = await local.read(local.engine.meta(name));
  const state = saved ? (JSON.parse(saved) as { pushed: number; pulled: number }) : { pushed: 0, pulled: 0 };
  // A server restored from a backup is behind what we last saw, so compare everything again.
  if ((await remote.read(remote.engine.version())) < state.pulled) state.pushed = state.pulled = 0;

  // A write, because that is what turns expired keys into deletions.
  const mine = await local.write(local.engine.changes(state.pushed));
  const { pushed, pulls, version } = await remote.write(
    (function* () {
      const theirs = (yield* remote.engine.changes(state.pulled)).changes;
      const wins = (id: string) => (mine.changes.get(id)?.updatedAt ?? -1) > (theirs.get(id)?.updatedAt ?? -1);
      const pushed = yield* remote.engine.receive([...mine.changes].filter(([id]) => wins(id)).map(([, change]) => change));
      const pulls = [...theirs].filter(([id]) => !wins(id)).map(([, change]) => change);
      // We still hold the server's write lock, so this covers our own changes and nobody else's.
      return { pushed, pulls, version: yield* remote.engine.version() };
    })(),
  );
  const pulled = await local.write(
    (function* () {
      const count = yield* local.engine.receive(pulls, mine.version);
      yield* local.engine.setMeta(name, JSON.stringify({ pushed: mine.version, pulled: version }));
      return count;
    })(),
  );
  return { pushed, pulled };
}
