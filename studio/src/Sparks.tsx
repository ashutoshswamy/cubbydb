import type { CSSProperties } from "react";
import type { Preview } from "./api";

/** Every key has a cell of its own in the sidebar, always the same one. It lights up when the entry changes. */
export function Sparks({ entries }: { entries: Preview[] }) {
  return (
    <div className="sparks" aria-hidden="true">
      {entries.filter(({ updatedAt }) => Date.now() - updatedAt < 3000).map(({ key, updatedAt }) => {
        const place = [...key].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) >>> 0, 7);
        return <i key={`${updatedAt} ${key}`} style={{ "--x": (place % 97) / 97, "--y": (place % 89) / 89 } as CSSProperties} />;
      })}
    </div>
  );
}
