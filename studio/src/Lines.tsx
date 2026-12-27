import { newLines } from "./fields";

/** Text with the lines marked that the other text does not have. */
export function Lines({ text, other }: { text: string; other: string }) {
  const differs = newLines(text, other);
  return <pre tabIndex={0}>{text.split("\n").map((line, index) => <span key={index} className={differs[index] ? "differs" : undefined}>{line}{"\n"}</span>)}</pre>;
}
