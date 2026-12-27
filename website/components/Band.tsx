import type { ReactNode } from "react";

/** A section of the home page: its heading, a line across the page, and what it shows. */
export function Band({ name, title, text, children }: { name: string; title: string; text?: ReactNode; children: ReactNode }) {
  return (
    <section className={`band ${name}`}>
      <div className="row"><div className="frame head"><h2>{title}</h2>{text && <p>{text}</p>}</div></div>
      <div className="row"><div className="frame body">{children}</div></div>
    </section>
  );
}
