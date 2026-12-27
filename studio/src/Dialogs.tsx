import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, type Entry, type ImportResult } from "./api";
import { Lines } from "./Lines";

/** The browser's own modal: it traps focus, closes on Escape and restores focus. */
export function Dialog({ title, wide, onCancel, children }: { title: string; wide?: boolean; onCancel(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : undefined}
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
  );
}

interface ConfirmProps {
  title: string;
  text: string;
  action: string;
  cancel?: string;
  onConfirm(): void;
  onCancel(): void;
}

export function ConfirmDialog({ title, text, action, cancel = "Cancel", onConfirm, onCancel }: ConfirmProps) {
  return (
    <Dialog title={title} onCancel={onCancel}>
      <p>{text}</p>
      <div className="actions">
        <button autoFocus onClick={onCancel}>{cancel}</button>
        <button className="danger" onClick={onConfirm}>{action}</button>
      </div>
    </Dialog>
  );
}

interface NameProps {
  title: string;
  label: string;
  action: string;
  initial?: string;
  /** When set, the action stays off until exactly this is typed. */
  mustMatch?: string;
  /** Rejects to show an error and stay open. */
  onSubmit(name: string): Promise<void>;
  onCancel(): void;
}

export function NameDialog({ title, label, action, initial = "", mustMatch, onSubmit, onCancel }: NameProps) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");
  const ready = mustMatch === undefined ? name !== "" : name === mustMatch;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) onSubmit(name).catch((reason: Error) => setError(reason.message));
  };
  return (
    <Dialog title={title} onCancel={onCancel}>
      <form onSubmit={submit}>
        <label>
          {label}
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} spellCheck={false} autoComplete="off" />
        </label>
        {error && <p className="problem" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancel</button>
          <button className={mustMatch === undefined ? "primary" : "danger"} disabled={!ready}>{action}</button>
        </div>
      </form>
    </Dialog>
  );
}

interface ConflictProps {
  entryKey: string;
  mine: string;
  /** null when the app deleted the entry. */
  current: Entry | null;
  onKeepMine(): void;
  onUseTheirs(): void;
  onCancel(): void;
}

export function ConflictDialog({ entryKey, mine, current, onKeepMine, onUseTheirs, onCancel }: ConflictProps) {
  const theirs = current ? JSON.stringify(current.value, null, 2) : "Deleted";
  return (
    <Dialog title={`"${entryKey}" changed while you were editing`} wide onCancel={onCancel}>
      <p>{current ? "Your app saved another version. Choose which one to keep." : "Your app deleted this entry. Save your version again, or let it go."}</p>
      <div className="versions">
        <section>
          <h3>Your version</h3>
          <Lines text={mine} other={current ? theirs : mine} />
        </section>
        <section>
          <h3>Saved version</h3>
          <Lines text={theirs} other={current ? mine : theirs} />
        </section>
      </div>
      <div className="actions">
        <button autoFocus onClick={onCancel}>Back to editing</button>
        <button onClick={onUseTheirs}>{current ? "Use saved version" : "Accept deletion"}</button>
        <button className="primary" onClick={onKeepMine}>Keep my version</button>
      </div>
    </Dialog>
  );
}

interface ImportProps {
  /** The chosen file's text. */
  json: string;
  fileName: string;
  onDone(result: ImportResult): void;
  onCancel(): void;
}

export function ImportDialog({ json, fileName, onDone, onCancel }: ImportProps) {
  const [existing, setExisting] = useState<"replace" | "skip">("replace");
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    setPreview(null);
    api.import(json, existing, true).then(
      (result) => current && setPreview(result),
      (reason: Error) => current && setError(reason.message),
    );
    return () => void (current = false);
  }, [json, existing]);

  const submit = () => {
    setBusy(true);
    api.import(json, existing, false).then(onDone, (reason: Error) => {
      setError(reason.message);
      setBusy(false);
    });
  };
  const changes = preview ? preview.added + preview.replaced : 0;

  return (
    <Dialog title={`Import ${fileName}`} onCancel={onCancel}>
      {error ? (
        <p className="problem" role="alert">{error}</p>
      ) : (
        <>
          <label className="check">
            <input type="checkbox" checked={existing === "skip"} onChange={(event) => setExisting(event.target.checked ? "skip" : "replace")} />
            Keep the current value of keys that already exist
          </label>
          <dl aria-live="polite">
            {(["added", "replaced", "skipped", "unchanged"] as const).map((name) => (
              <div key={name}>
                <dt>{name[0]!.toUpperCase() + name.slice(1)}</dt>
                <dd>{preview ? preview[name].toLocaleString("en") : "…"}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <div className="actions">
        <button autoFocus onClick={onCancel}>Cancel</button>
        {!error && (
          <button className="primary" disabled={busy || changes === 0} onClick={submit}>
            {preview && changes === 0 ? "Nothing to import" : `Import ${changes.toLocaleString("en")} ${changes === 1 ? "entry" : "entries"}`}
          </button>
        )}
      </div>
    </Dialog>
  );
}
