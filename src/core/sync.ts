import type { Backend } from "./backend.js";
import { idText } from "./engine.js";

export interface SyncResult {
  /** Changes sent to the server. */
  pushed: number;
  /** Changes received from it. */
  pulled: number;
}

/** What both sides had at the last sync, in change numbers. */
interface State {
  /** Ours that the server has seen. */
  pushed: number;
  /** The server's that we have seen. */
  pulled: number;
  /** Ours after the first and up to the second only repeat what the server sent. Missing in files last synced by 0.1.2 or older. */
  received?: [number, number];
}

/**
 * Exchanges everything that changed since the last sync. If both sides changed
 * a key, the later change wins and the other goes into history.
 *
 * Deletions are only remembered for a while. If one side has forgotten some since
 * the last sync, the other looks for them: an entry both had then, that did not
 * change here and is missing there, was deleted there.
 *
 * Stopping at any point is safe: progress is saved last, and repeating a sync
 * leaves out what already arrived.
 */
export async function sync(local: Backend, remote: Backend): Promise<SyncResult> {
  const id = await remote.read(remote.engine.meta("id"));
  const name = `sync:${id}`;
  const saved = await local.read(local.engine.meta(name));
  let state: State = saved ? (JSON.parse(saved) as State) : { pushed: 0, pulled: 0 };
  // A server restored from a backup is behind what we last saw, so compare everything again.
  if ((await remote.read(remote.engine.version())) < state.pulled) state = { pushed: 0, pulled: 0 };
  const [from, to] = state.received ?? [0, 0];
  const isReceived = (version: number) => version > from && version <= to;

  // A write, because that is what turns expired keys into deletions.
  const mine = await local.write(
    (function* () {
      const { version, changes } = yield* local.engine.changes(state.pushed);
      for (const [id, change] of changes) if (isReceived(change.version)) changes.delete(id);
      const forgot = (yield* local.engine.pruned()) > state.pushed;
      return { version, changes, ids: forgot ? new Set((yield* local.engine.ids()).map(idText)) : undefined };
    })(),
  );
  const { pushed, pulls, version, ids } = await remote.write(
    (function* () {
      const theirs = (yield* remote.engine.changes(state.pulled)).changes;
      const wins = (id: string) => (mine.changes.get(id)?.updatedAt ?? -1) > (theirs.get(id)?.updatedAt ?? -1);
      let pushed = yield* remote.engine.receive([...mine.changes].filter(([id]) => wins(id)).map(([, change]) => change));
      if (mine.ids) pushed += yield* remote.engine.deleteMissing(mine.ids, (version) => version <= state.pulled);
      const pulls = [...theirs].filter(([id]) => !wins(id)).map(([, change]) => change);
      const forgot = (yield* remote.engine.pruned()) > state.pulled;
      const ids = forgot ? new Set((yield* remote.engine.ids()).map(idText)) : undefined;
      // We still hold the server's write lock, so this covers our own changes and nobody else's.
      return { pushed, pulls, version: yield* remote.engine.version(), ids };
    })(),
  );
  const pulled = await local.write(
    (function* () {
      const before = yield* local.engine.version();
      let count = yield* local.engine.receive(pulls, mine.version);
      if (ids) count += yield* local.engine.deleteMissing(ids, (version) => version <= state.pushed || isReceived(version));
      const received: [number, number] = [before, yield* local.engine.version()];
      yield* local.engine.setMeta(name, JSON.stringify({ pushed: mine.version, pulled: version, received } satisfies State));
      return count;
    })(),
  );
  return { pushed, pulled };
}
