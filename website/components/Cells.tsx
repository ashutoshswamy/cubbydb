import type { CSSProperties } from "react";
import { PICTURES, type Picture } from "@/lib/cells";

const KIND: Record<string, string> = { "#": "cell", "+": "cell pale", "*": "cell lit" };

/** A picture made of cells. `--i` is how late each cell comes when the picture builds, from 0 to 1. It repeats what the text beside it says, so screen readers skip it. */
export function Cells({ picture }: { picture: Picture }) {
  const rows = PICTURES[picture];
  return (
    <svg className="cells" viewBox={`0 0 ${rows[0]!.length} ${rows.length}`} aria-hidden="true">
      {rows.flatMap((row, y) => [...row].map((kind, x) => KIND[kind] && (
        <rect key={`${x} ${y}`} className={KIND[kind]} x={x + 0.09} y={y + 0.09} width=".82" height=".82" rx=".2" style={{ "--i": +((x + y) / (row.length + rows.length)).toFixed(2) } as CSSProperties} />
      )))}
    </svg>
  );
}
