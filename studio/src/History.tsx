import { ArrowUturnLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { api, type Version } from "./api";
import { Lines } from "./Lines";

interface Props {
  table: string;
  entryKey: string;
  /** The entry's current version; the list reloads when it changes. */
  version: number;
  /** What the entry holds now, as text, to show what differs. */
  current: string;
  readOnly: boolean;
  onRestore(version: number): void;
  onError(error: unknown): void;
}

export function History({ table, entryKey, version, current: now, readOnly, onRestore, onError }: Props) {
  const [versions, setVersions] = useState<Version[] | null>(null);

  useEffect(() => {
    let current = true;
    api.history(table, entryKey).then((list) => current && setVersions(list), (error) => current && onError(error));
    return () => void (current = false);
  }, [table, entryKey, version, onError]);

  if (!versions) return null;
  return (
    <section className="history" aria-label="History">
      {versions.length === 0 && <p>No earlier versions. One is kept each time this entry changes.</p>}
      {versions.map((item) => (
        <details key={item.version}>
          <summary>
            <time>{new Date(item.savedAt).toLocaleString()}</time>
            <span className="preview">{JSON.stringify(item.value).slice(0, 200)}</span>
            <ChevronRightIcon />
          </summary>
          <Lines text={JSON.stringify(item.value, null, 2)} other={now} />
          {!readOnly && <button onClick={() => onRestore(item.version)}><ArrowUturnLeftIcon />Restore this version</button>}
        </details>
      ))}
    </section>
  );
}
