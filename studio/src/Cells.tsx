import type { CSSProperties } from "react";
// The website's pictures, so that both draw the same ones.
import { PICTURES, type Picture } from "../../website/lib/cells";

const KIND: Record<string, string> = { "#": "cell", "+": "cell pale", "*": "cell lit" };

/** A picture made of cells, for decoration. It puts itself together from one corner. */
export function Cells({ picture }: { picture: Picture }) {
  const rows = PICTURES[picture];
  return (
    <svg className="cells" viewBox={`0 0 ${rows[0]!.length} ${rows.length}`} aria-hidden="true">
      {rows.flatMap((row, y) => [...row].map((kind, x) => KIND[kind] && (
        <rect key={`${x} ${y}`} className={KIND[kind]} x={x + 0.09} y={y + 0.09} width=".82" height=".82" rx=".2" style={{ "--i": (x + y) / (row.length + rows.length) } as CSSProperties} />
      )))}
    </svg>
  );
}
