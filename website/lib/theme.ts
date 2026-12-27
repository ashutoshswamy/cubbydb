const KEY = "cubbydb-theme";
const EVENT = "cubbydb-theme-changed";

/** Runs before the first paint, so that the page never shows in the wrong theme. Storage can be blocked, and then the device decides. */
export const THEME_SCRIPT = `{let t;try{t=localStorage.getItem("${KEY}")}catch{}document.documentElement.dataset.theme=t==="light"||t==="dark"?t:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}`;

export const theme = () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export function show(next: string) {
  document.documentElement.dataset.theme = next;
  dispatchEvent(new Event(EVENT));
}

export function choose(next: string) {
  try { localStorage.setItem(KEY, next); } catch {}
  show(next);
}

export function chosen() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

export function onTheme(run: () => void) {
  addEventListener(EVENT, run);
  return () => removeEventListener(EVENT, run);
}
