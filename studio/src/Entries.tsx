import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { Page, Preview } from "./api";
import { changedFields, describe, pickColumns, readFields } from "./fields";
import { move } from "./move";

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
function ago(time: number): string {
  const seconds = (time - Date.now()) / 1000;
  for (const [unit, size] of [["day", 86400], ["hour", 3600], ["minute", 60]] as const) {
    if (seconds <= -size) return relative.format(Math.ceil(seconds / size), unit);
  }
  return "just now";
}

function moveInList(event: KeyboardEvent) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(".row")];
  rows[rows.indexOf(document.activeElement as HTMLElement) + step]?.focus();
}

interface Row extends Preview {
  index: number;
  object: ReturnType<typeof readFields>;
  /** The fields that changed while this list was open. */
  changed: string[];
  /** Whether the entry was added while this list was open. */
  added: boolean;
}

/** The rows of a page, compared with the ones shown before it. */
function toRows(page: Page, before: Map<string, Row> | null): Row[] {
  return page.entries.map((entry, index) => {
    const object = readFields(entry.preview);
    const was = before?.get(entry.key);
    if (was?.updatedAt === entry.updatedAt) return { ...entry, index, object, changed: was.changed, added: was.added };
    const changed = object && was?.object ? changedFields(object.fields, was.object.fields) : [];
    return { ...entry, index, object, changed, added: !!before && !was && isRecent(entry) };
  });
}

const isRecent = ({ updatedAt }: Preview) => Date.now() - updatedAt < 3000;

function Value({ row, columns }: { row: Row; columns: string[] }) {
  const { object } = row;
  if (!object || !columns.some((name) => object.fields.has(name))) {
    return <span className={row.type === "string" || row.type === "text" ? "whole tok-string" : "whole"}>{row.preview}</span>;
  }
  const more = object.fields.size - columns.filter((name) => object.fields.has(name)).length;
  return (
    <>
      {columns.map((name) => {
        if (!object.fields.has(name)) return <span key={name}>{object.cut && "…"}</span>;
        const { text, kind } = describe(object.fields.get(name));
        const lit = row.changed.includes(name);
        // A new element for each change, so that the highlight plays again.
        return <span key={lit ? `${name} ${row.updatedAt}` : name} className={`tok-${kind}`} title={text}><span className="hidden">{name}: </span><span className={lit ? "lit" : undefined}>{text}</span></span>;
      })}
      <span className="extra">{(more > 0 || object.cut) && <>+{more || ""}<span className="hidden"> more fields</span></>}</span>
    </>
  );
}

interface Props {
  page: Page;
  current: string | undefined;
  onOpen(key: string): void;
  onMore(): void;
}

export function Entries({ page, current, onOpen, onMore }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(4);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setRoom(Math.min(6, Math.max(1, Math.floor((entry!.contentRect.width - 250) / 100))));
    });
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, []);

  const shown = useRef<Map<string, Row>>(null);
  const rows = useMemo(() => toRows(page, shown.current), [page]);
  const body = useRef<HTMLUListElement>(null);
  // When an entry comes or goes, the others slide to their new place. Another search replaces the list at once.
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = new Map(rows.map((row) => [row.key, row]));
    if (!before) return;
    const stayed = rows.filter(({ key }) => before.has(key));
    const difference = rows.length + before.size - 2 * stayed.length;
    if (difference === 0 || difference > 3) return;
    for (const { key, index } of stayed.slice(0, 200)) {
      const by = before.get(key)!.index - index;
      if (by) move(body.current!.children[index]!, { translate: [`0 ${by * 100}%`, "0 0"] }, 280);
    }
  }, [rows]);
  const columns = useMemo(() => pickColumns(rows.flatMap(({ object }) => (object ? [object.fields] : [])), room), [rows, room]);

  const at = rows.findIndex(({ key }) => key === current);

  return (
    <div ref={list} className="list" onKeyDown={moveInList} style={{ "--columns": columns.length || 1 } as CSSProperties}>
      <div className="columns" aria-hidden="true">
        <span>Key</span>
        {columns.length > 0 ? columns.map((name) => <span key={name} className="field" title={name}>{name}</span>) : <span>Value</span>}
        <span />
        <span className="time">Updated</span>
      </div>
      <ul ref={body} aria-label="Entries" data-open={at >= 0 || undefined} style={{ "--at": at } as CSSProperties}>
        {rows.map((row) => (
          <li key={row.key} className={row.added ? "added" : undefined}>
            <button className="row" aria-current={row.key === current} onClick={() => onOpen(row.key)}>
              {/* A new element for each change, so that the highlight plays again. */}
              {isRecent(row) && !columns.some((name) => row.changed.includes(name)) && <i key={row.updatedAt} className="changed" />}
              <span className="key" title={row.key}>{row.key}</span>
              <Value row={row} columns={columns} />
              <time className="time" title={new Date(row.updatedAt).toLocaleString()}>{ago(row.updatedAt)}</time>
            </button>
          </li>
        ))}
      </ul>
      {page.cursor !== undefined && <button className="more" onClick={onMore}>Load more</button>}
    </div>
  );
}
