import { useRef } from "react";

/** Text that lights up when it changes, but not when it first appears. */
export function Lit({ children }: { children: string }) {
  const first = useRef<string | null>(children);
  if (first.current !== children) first.current = null;
  // A new element for each change, so that the highlight plays again.
  return <span key={children} className={first.current === null ? "lit" : undefined}>{children}</span>;
}
