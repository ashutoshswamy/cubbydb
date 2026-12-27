import { EyeIcon, EyeSlashIcon } from "@heroicons/react/24/outline";
import { useState, type FormEvent } from "react";
import { api } from "./api";
import { Cells } from "./Cells";
import { Maker } from "./Maker";

export function SignIn({ onDone }: { onDone(): void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const toggleLabel = visible ? "Hide password" : "Show password";
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api.signIn(String(form.get("name")), String(form.get("password")));
      onDone();
    } catch (reason) {
      setError((reason as Error).message);
      setBusy(false);
    }
  };
  return (
    <main className="page">
      <Cells picture="encryption" />
      <h1>Sign in to CubbyDB Studio</h1>
      <form onSubmit={submit}>
        <label>
          Name
          <input name="name" autoComplete="username" autoFocus required spellCheck={false} />
        </label>
        <div className="password">
          <label>
            Password
            <input name="password" type={visible ? "text" : "password"} autoComplete="current-password" required spellCheck={false} autoCapitalize="none" />
          </label>
          <button type="button" className="icon" aria-label={toggleLabel} title={toggleLabel} onClick={() => setVisible(!visible)}>
            {visible ? <EyeSlashIcon /> : <EyeIcon />}
          </button>
        </div>
        {error && <p className="problem" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>Sign in</button>
      </form>
      <Maker />
    </main>
  );
}
