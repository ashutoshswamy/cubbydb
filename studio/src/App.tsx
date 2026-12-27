import {
  ArrowDownTrayIcon, ArrowPathIcon, ArrowRightStartOnRectangleIcon, ArrowUpTrayIcon, ArrowUturnLeftIcon, CheckCircleIcon, CheckIcon, ClipboardIcon, ClockIcon, DocumentPlusIcon,
  ExclamationCircleIcon, FunnelIcon, LockClosedIcon, MagnifyingGlassIcon, MoonIcon, PencilIcon, PlusIcon, SignalSlashIcon, SunIcon, TableCellsIcon, TrashIcon, XMarkIcon,
} from "@heroicons/react/24/outline";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Cells } from "./Cells";
import { api, ApiError, type Entry, type Info, type Page } from "./api";
import { ConfirmDialog, ConflictDialog, ImportDialog, NameDialog } from "./Dialogs";
import { Entries } from "./Entries";
import { Expiry } from "./Expiry";
import { Filter } from "./Filter";
import { History } from "./History";
import { findProblem, JsonEditor } from "./JsonEditor";
import { Lit } from "./Lit";
import { Maker } from "./Maker";
import { Menu } from "./Menu";
import { move } from "./move";
import { SignIn } from "./SignIn";
import { Sparks } from "./Sparks";

/** The entry in the editor. `entry` is null while creating one. */
interface Open {
  /** Changes whenever other text must be loaded into the editor. */
  id: number;
  entry: Entry | null;
  key: string;
  text: string;
  /** The text this one replaced, when a newer version of the same entry was loaded. */
  was?: string | undefined;
  savedText: string;
  /** As the date field shows it, or "" for never. */
  expires: string;
  savedExpires: string;
}

type DialogState =
  | { kind: "unsaved"; proceed(): void }
  | { kind: "conflict"; current: Entry | null }
  | { kind: "import"; json: string; fileName: string }
  | { kind: "delete-entry" | "new-table" | "rename-table" | "delete-table" };

const format = (value: unknown) => JSON.stringify(value, null, 2);
const isDirty = (open: Open | null) => open !== null && (open.text !== open.savedText || open.expires !== open.savedExpires || (!open.entry && open.key !== ""));

/** What a datetime-local field expects: local time, without a zone. */
function toField(time: number | null): string {
  if (time === null) return "";
  return new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

/** Starts a download without leaving the page. */
function download(path: string): void {
  const link = document.createElement("a");
  link.href = path;
  link.download = "";
  link.click();
}

let nextId = 0;
const opened = (entry: Entry, was?: string): Open => {
  const text = format(entry.value);
  const expires = toField(entry.expiresAt);
  return { id: nextId++, entry, key: entry.key, text, was, savedText: text, expires, savedExpires: expires };
};

function useTheme() {
  const [theme, setTheme] = useState(
    () => localStorage.getItem("cubby-theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
  );
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    localStorage.setItem("cubby-theme", next);
    const apply = () => {
      document.documentElement.dataset.theme = next;
      setTheme(next);
    };
    if (document.startViewTransition) document.startViewTransition(apply);
    else apply();
  };
  return [theme, toggle] as const;
}

export function App() {
  const [theme, toggleTheme] = useTheme();
  const [info, setInfo] = useState<Info | null>(null);
  const [fatal, setFatal] = useState("");
  const [table, setTable] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [inValues, setInValues] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [where, setWhere] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [page, setPage] = useState<Page | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [saving, setSaving] = useState(false);
  const [online, setOnline] = useState(true);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean; undo?: () => void } | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const dirty = isDirty(open);
  const readOnly = info?.readOnly ?? true;
  const problem = open ? (open.key === "" ? "Enter a key." : findProblem(open.text)) : undefined;

  const say = (text: string) => setNotice({ text, error: false });
  const report = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.code === "SIGN_IN") setSignedOut(true);
    else if (error instanceof ApiError && error.code === "NO_SESSION") setFatal(error.message);
    else setNotice({ text: (error as Error).message, error: true });
  }, []);

  /** Loads the table list and makes sure an existing table is selected. */
  const loadTables = useCallback(async (select?: string) => {
    const next = await api.info();
    setInfo(next);
    setTable((current) => {
      const wanted = select ?? current;
      if (next.tables.some(({ name }) => name === wanted)) return wanted;
      return (next.tables.find(({ name }) => name === "main") ?? next.tables[0])?.name ?? "";
    });
    return next.tables;
  }, []);

  const start = useCallback(() => {
    setSignedOut(false);
    loadTables().catch((error: Error) => {
      if (error instanceof ApiError && error.code === "SIGN_IN") setSignedOut(true);
      else setFatal(error.message);
    });
  }, [loadTables]);
  useEffect(start, [start]);

  useEffect(() => {
    const timer = setTimeout(() => setQ(search), 150);
    return () => clearTimeout(timer);
  }, [search]);

  const listRequest = useRef<AbortController>(null);
  const loadList = useCallback(
    async (limit = 100) => {
      listRequest.current?.abort();
      const request = (listRequest.current = new AbortController());
      if (!table) return setPage({ entries: [] });
      try {
        setPage(await api.search(table, { q, inValues, where, limit }, request.signal));
      } catch (error) {
        if (!request.signal.aborted) report(error);
      }
    },
    [table, q, inValues, where, report],
  );

  useEffect(() => void loadList(), [loadList]);

  async function loadMore() {
    const request = listRequest.current!;
    try {
      const next = await api.search(table, { q, inValues, where, cursor: page!.cursor! }, request.signal);
      setPage((current) => ({ ...next, entries: [...current!.entries, ...next.entries] }));
    } catch (error) {
      if (!request.signal.aborted) report(error);
    }
  }

  const latestList = useRef(loadList);
  latestList.current = loadList;

  /** Reloads counts and rows, keeping as many rows as were on screen. */
  async function refresh() {
    try {
      const tables = await loadTables();
      // If the table is gone or something else was chosen meanwhile, the new list loads by itself.
      if (latestList.current !== loadList || !tables.some(({ name }) => name === table)) return;
      await loadList(Math.min(1000, Math.max(100, page?.entries.length ?? 0)));
    } catch (error) {
      report(error);
    }
  }

  /** Something changed in the database. An open edit is never touched; saving it handles conflicts. */
  async function onLiveUpdate() {
    void refresh();
    if (!open?.entry || dirty || saving) return;
    const { id, entry } = open;
    const latest = await api.entry(table, entry.key).catch(() => null);
    if (!latest || latest.version === entry.version) return;
    setOpen((now) => (now?.id === id && !isDirty(now) ? opened(latest, now.text) : now));
  }
  const latestUpdate = useRef(onLiveUpdate);
  latestUpdate.current = onLiveUpdate;
  const connected = info !== null && !signedOut;
  useEffect(() => {
    if (!connected) return;
    const events = new EventSource("/api/events");
    let lost = false;
    events.onmessage = () => void latestUpdate.current();
    events.onerror = () => setOnline(!(lost = true));
    events.onopen = () => {
      // Catch up on what changed meanwhile.
      if (lost) void latestUpdate.current();
      setOnline(!(lost = false));
    };
    return () => events.close();
  }, [connected]);

  /** Runs an action that would replace the editor, asking first if there are unsaved changes. */
  function leave(proceed: () => void) {
    if (dirty) setDialog({ kind: "unsaved", proceed });
    else proceed();
  }

  const selectTable = (name: string) =>
    leave(() => {
      setOpen(null);
      setPage(null);
      setSearch("");
      setQ("");
      setFiltering(false);
      setWhere("");
      setNotice(null);
      setTable(name);
    });

  const openEntry = (key: string) =>
    leave(async () => {
      setNotice(null);
      try {
        setOpen(opened(await api.entry(table, key)));
      } catch (error) {
        report(error);
        void refresh();
      }
    });

  const newEntry = () =>
    leave(() => {
      setNotice(null);
      setOpen({ id: nextId++, entry: null, key: "", text: "{}", savedText: "{}", expires: "", savedExpires: "" });
    });

  const closeEntry = () =>
    leave(() => {
      setOpen(null);
      searchBox.current?.focus();
    });

  async function save(expectedVersion = open?.entry?.version ?? null) {
    if (!open || readOnly || saving || (open.entry && !dirty)) return;
    if (problem) return setNotice({ text: problem, error: true });
    const { id, key, text, expires, savedExpires } = open;
    setSaving(true);
    try {
      const entry = await api.save(table, key, {
        json: text,
        expectedVersion,
        ...(expires !== savedExpires && { expiresAt: expires ? new Date(expires).getTime() : null }),
      });
      // Keep anything typed while the request was running.
      setOpen((now) => (now?.id === id ? { ...now, entry, savedText: text, savedExpires: expires } : now));
      say(`Saved "${key}".`);
      void refresh();
    } catch (error) {
      if (error instanceof ApiError && error.code === "CONFLICT") setDialog({ kind: "conflict", current: error.current });
      else report(error);
    } finally {
      setSaving(false);
    }
  }

  async function deleteEntry() {
    const { key, version } = open!.entry!;
    setDialog(null);
    setSaving(true); // The live update for this change must not look the entry up again.
    try {
      await api.deleteEntry(table, key, version);
      setOpen(null);
      setNotice({ text: `Deleted "${key}".`, error: false, undo: () => void undoDelete(key) });
      searchBox.current?.focus();
    } catch (error) {
      if (error instanceof ApiError && error.code === "CONFLICT") {
        setOpen(error.current && opened(error.current));
        setNotice({
          text: error.current ? "Not deleted: your app just changed this entry. The latest version is shown." : "Your app had already deleted this entry.",
          error: true,
        });
      } else report(error);
    } finally {
      setSaving(false);
    }
    void refresh();
  }

  async function undoDelete(key: string) {
    try {
      const [latest] = await api.history(table, key);
      if (!latest) throw new Error("This database keeps no history, so the entry cannot be brought back.");
      await api.restore(table, key, latest.version, null);
      say(`Restored "${key}".`);
    } catch (error) {
      report(error);
    }
    void refresh();
  }

  const restore = (version: number) =>
    leave(async () => {
      const entry = open!.entry!;
      try {
        setOpen(opened(await api.restore(table, entry.key, version, entry.version), open!.text));
        say(`Restored an earlier version of "${entry.key}".`);
      } catch (error) {
        if (error instanceof ApiError && error.code === "CONFLICT") {
          setOpen(error.current && opened(error.current));
          setNotice({ text: "Not restored: your app just changed this entry. The latest version is shown.", error: true });
        } else report(error);
      }
      void refresh();
    });

  async function pickImport(file: File | undefined) {
    if (!file) return;
    if (file.size > 100 * 1024 * 1024) return report(new Error("This file is over 100 MB. Use: npx cubbydb import"));
    const json = await file.text();
    leave(() => {
      setOpen(null);
      setDialog({ kind: "import", json, fileName: file.name });
    });
  }

  async function signOut() {
    await api.signOut().catch(() => {});
    setOpen(null);
    setInfo(null);
    setSignedOut(true);
  }

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  const shortcuts = (event: globalThis.KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!dialog) void save();
    } else if (event.key === "/" && !dialog && !(event.target as HTMLElement).closest("input, select, [contenteditable]")) {
      event.preventDefault();
      searchBox.current?.focus();
    }
  };
  const latestShortcuts = useRef(shortcuts);
  latestShortcuts.current = shortcuts;
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => latestShortcuts.current(event);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  if (signedOut) return <SignIn onDone={start} />;
  if (fatal) {
    return (
      <main className="page">
        <h1>Studio cannot open your data</h1>
        <p>{fatal}</p>
      </main>
    );
  }
  if (!info) return null;

  const setter = table === "main" ? "db" : `db.table(${JSON.stringify(table)})`;
  const className = info.isFile ? "CubbyDB" : "RemoteDB";
  const sample = `import { ${className} } from "cubbydb";

const db = new ${className}({ ${info.isFile ? `path: ${JSON.stringify(info.database)}` : "url: process.env.DATABASE_URL"} });
await ${setter}.set("user_123", { balance: 500 });`;
  const closeDialog = () => setDialog(null);
  const themeLabel = theme === "dark" ? "Light theme" : "Dark theme";

  return (
    <div className={open ? "app editing" : "app"}>
      <header className="shell">
        <div className="brand">
          <img src="/icon.svg" alt="" width="20" height="20" />
          <h1>CubbyDB Studio</h1>
          <Menu
            label="Database actions"
            items={[
              { label: "Export as JSON", icon: ArrowUpTrayIcon, onSelect: () => download("/api/export") },
              ...(readOnly ? [] : [
                ...(info.isFile ? [{ label: "Download backup", icon: ArrowDownTrayIcon, onSelect: () => download("/api/backup") }] : []),
                { label: "Import JSON", icon: DocumentPlusIcon, onSelect: () => filePicker.current!.click() },
              ]),
            ]}
          />
          <input
            ref={filePicker}
            type="file"
            accept=".json,application/json"
            aria-label="JSON file to import"
            hidden
            onChange={(event) => {
              void pickImport(event.target.files?.[0]);
              // So that choosing the same file again counts as a change.
              event.target.value = "";
            }}
          />
        </div>

        <nav aria-label="Tables">
          <ul style={{ "--at": info.tables.findIndex(({ name }) => name === table) } as CSSProperties}>
            {info.tables.map(({ name, count }) => (
              <li key={name}>
                <button className="table" aria-current={name === table} onClick={() => name !== table && selectTable(name)}>
                  <TableCellsIcon />
                  <span className="label">{name}</span>
                  <span className="count"><Lit>{count.toLocaleString("en")}</Lit><span className="hidden"> {count === 1 ? "entry" : "entries"}</span></span>
                </button>
              </li>
            ))}
          </ul>
          {!readOnly && <button className="quiet" onClick={() => leave(() => setDialog({ kind: "new-table" }))}><PlusIcon />New table</button>}
        </nav>

        <Sparks entries={page?.entries ?? []} />

        <div className="where">
          {!online && <p className="offline" role="status"><SignalSlashIcon />Not connected. Trying again.</p>}
          <p className="file" title={info.database}><bdi>{info.database}</bdi></p>
          {readOnly && <span className="badge"><LockClosedIcon />Read-only</span>}
          {info.user && <button className="quiet" title="Sign out" onClick={() => leave(() => void signOut())}><ArrowRightStartOnRectangleIcon /><span>{info.user}: Sign out</span></button>}
          <button className="icon" aria-label={themeLabel} title={themeLabel} onClick={toggleTheme}>
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </button>
          <Maker />
        </div>
      </header>

      <main>
        <div className="title">
          <h2>{table || "No tables"}</h2>
          {!readOnly && table && (
            <>
              <Menu
                label="Table actions"
                items={[
                  { label: "Rename table", icon: PencilIcon, onSelect: () => setDialog({ kind: "rename-table" }) },
                  { label: "Delete table", icon: TrashIcon, danger: true, onSelect: () => setDialog({ kind: "delete-table" }) },
                ]}
              />
              <button className="primary" onClick={newEntry}><PlusIcon />Add entry</button>
            </>
          )}
        </div>
        <div className="toolbar">
          <div className="search">
            <MagnifyingGlassIcon />
            <input
              ref={searchBox}
              title="Press / to search"
              type="search"
              aria-label={inValues ? "Search keys and values" : "Search keys"}
              placeholder={inValues ? "Search keys and values" : "Search keys"}
              value={search}
              maxLength={1000}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <label>
            <input type="checkbox" checked={inValues} onChange={(event) => setInValues(event.target.checked)} />
            Include values
          </label>
          <button
            className="icon"
            aria-label="Filter by field"
            title="Filter by field"
            aria-pressed={filtering}
            onClick={() => {
              setFiltering(!filtering);
              setWhere("");
            }}
          >
            <FunnelIcon />
          </button>
          <button className="icon" aria-label="Refresh" title="Refresh"
            onClick={(event) => {
              move(event.currentTarget.firstElementChild!, { rotate: ["0deg", "360deg"] }, 600);
              void refresh();
            }}
          >
            <ArrowPathIcon />
          </button>
        </div>

        {filtering && <Filter onChange={setWhere} />}

        {!page && <p className="loading"><span className="hidden">Loading…</span>{[..."123456"].map((n) => <i key={n} />)}</p>}
        {page && page.entries.length > 0 && (
          <Entries page={page} current={open?.entry?.key} onOpen={openEntry} onMore={() => void loadMore()} />
        )}
        {page?.entries.length === 0 && (q !== "" || where !== "") && (
          <div className="empty">
            <h3>{q ? `Nothing matches “${q}”` : "Nothing matches this filter"}</h3>
            {q && !inValues && !where && <p>Only keys were searched. Turn on “Include values” to look inside them.</p>}
          </div>
        )}
        {page?.entries.length === 0 && q === "" && where === "" && table !== "" && (
          <div className="empty">
            <Cells picture="data" />
            <h3>This table is empty</h3>
            <p>Save something from your app{readOnly ? "" : ", or add an entry here"}.</p>
            <pre tabIndex={0}>{sample}</pre>
            <div className="actions">
              <button onClick={() => navigator.clipboard.writeText(sample).then(() => say("Code copied."), report)}><ClipboardIcon />Copy code</button>
              {!readOnly && <button onClick={newEntry}><PlusIcon />Add entry</button>}
            </div>
          </div>
        )}
      </main>

      {open && (
        <aside aria-label="Editor">
          <div className="toolbar">
            {open.entry ? (
              <h2 title={open.key}>{open.key}</h2>
            ) : (
              <label className="new-key">
                Key
                <input autoFocus value={open.key} onChange={(event) => setOpen({ ...open, key: event.target.value })} spellCheck={false} autoComplete="off" />
              </label>
            )}
            {open.entry && (
              <button className="icon" aria-label="History" title="History" aria-pressed={showHistory} onClick={() => setShowHistory(!showHistory)}>
                <ClockIcon />
              </button>
            )}
            <button className="icon" aria-label="Close" title="Close" onClick={closeEntry}>
              <XMarkIcon />
            </button>
          </div>
          {open.key.includes(".") && (
            <p className="hint">This key contains a dot. In code, use <code>{`${setter}.get([${JSON.stringify(open.key)}])`}</code></p>
          )}
          <JsonEditor key={open.id} initial={open.text} was={open.was} readOnly={readOnly} onChange={(text) => setOpen((now) => now && { ...now, text })} />
          {showHistory && open.entry && (
            <History table={table} entryKey={open.entry.key} version={open.entry.version} current={open.savedText} readOnly={readOnly} onRestore={restore} onError={report} />
          )}
          <Expiry key={`expiry-${open.id}`} value={open.expires} readOnly={readOnly} onChange={(expires) => setOpen((now) => now && { ...now, expires })} />
          <div className="footer">
            <p className={problem ? "problem" : ""} role="status">
              {problem ?? (dirty ? "Unsaved changes" : open.entry && <Lit key={open.key}>{`Updated ${new Date(open.entry.updatedAt).toLocaleString()}`}</Lit>)}
            </p>
            {!readOnly && open.entry && <button className="quiet" onClick={() => setDialog({ kind: "delete-entry" })}><TrashIcon />Delete entry</button>}
            {!readOnly && (
              <button className="primary" disabled={!!problem || saving || (!!open.entry && !dirty)} onClick={() => void save()}><CheckIcon />Save</button>
            )}
          </div>
        </aside>
      )}

      <div className="notices" role="status">
        {notice && (
          <div className={notice.error ? "notice error" : "notice"}>
            {notice.error ? <ExclamationCircleIcon /> : <CheckCircleIcon />}
            <span>{notice.text}</span>
            {notice.undo && <button className="quiet" onClick={notice.undo}><ArrowUturnLeftIcon />Undo</button>}
            <button className="icon" aria-label="Dismiss" title="Dismiss" onClick={() => setNotice(null)}><XMarkIcon /></button>
          </div>
        )}
      </div>

      {dialog?.kind === "unsaved" && (
        <ConfirmDialog
          title="Discard your changes?"
          text={`"${open?.key || "The new entry"}" has changes that are not saved.`}
          action="Discard changes"
          cancel="Keep editing"
          onCancel={closeDialog}
          onConfirm={() => {
            closeDialog();
            dialog.proceed();
          }}
        />
      )}
      {dialog?.kind === "delete-entry" && (
        <ConfirmDialog
          title={`Delete "${open!.key}"?`}
          text="Undo is offered right after, unless this database keeps no history."
          action="Delete entry"
          onCancel={closeDialog}
          onConfirm={() => void deleteEntry()}
        />
      )}
      {dialog?.kind === "conflict" && (
        <ConflictDialog
          entryKey={open!.key}
          mine={open!.text}
          current={dialog.current}
          onCancel={closeDialog}
          onKeepMine={() => {
            closeDialog();
            void save(dialog.current?.version ?? null);
          }}
          onUseTheirs={() => {
            closeDialog();
            setOpen(dialog.current && opened(dialog.current, open!.text));
            void refresh();
          }}
        />
      )}
      {dialog?.kind === "import" && (
        <ImportDialog
          json={dialog.json}
          fileName={dialog.fileName}
          onCancel={closeDialog}
          onDone={({ added, replaced }) => {
            closeDialog();
            say(`Imported ${(added + replaced).toLocaleString("en")} entries.`);
            void refresh();
          }}
        />
      )}
      {dialog?.kind === "new-table" && (
        <NameDialog
          title="New table"
          label="Name"
          action="Create table"
          onCancel={closeDialog}
          onSubmit={async (name) => {
            await api.createTable(name);
            closeDialog();
            setOpen(null);
            setSearch("");
            await loadTables(name);
          }}
        />
      )}
      {dialog?.kind === "rename-table" && (
        <NameDialog
          title={`Rename "${table}"`}
          label="New name"
          action="Rename table"
          initial={table}
          onCancel={closeDialog}
          onSubmit={async (name) => {
            await api.renameTable(table, name);
            closeDialog();
            say(`Renamed to "${name}". Update the name in your app too.`);
            await loadTables(name);
          }}
        />
      )}
      {dialog?.kind === "delete-table" && (
        <NameDialog
          title={`Delete "${table}" and everything in it?`}
          label={`This cannot be undone. Type ${table} to confirm.`}
          action="Delete table"
          mustMatch={table}
          onCancel={closeDialog}
          onSubmit={async () => {
            await api.deleteTable(table);
            closeDialog();
            setOpen(null);
            say(`Deleted table "${table}".`);
            await loadTables();
          }}
        />
      )}
    </div>
  );
}
