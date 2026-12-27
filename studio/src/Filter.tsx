import { useEffect, useState } from "react";

const OPERATORS = [
  ["eq", "is"],
  ["ne", "is not"],
  ["gt", "is more than"],
  ["gte", "is at least"],
  ["lt", "is less than"],
  ["lte", "is at most"],
  ["contains", "contains"],
] as const;

/** "5" and "true" mean a number and a boolean; anything that is not JSON is text. */
function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Reports the filter as JSON, or "" while it is incomplete. */
export function Filter({ onChange }: { onChange(where: string): void }) {
  const [field, setField] = useState("");
  const [operator, setOperator] = useState("eq");
  const [value, setValue] = useState("");

  useEffect(() => {
    const complete = value !== "" && field.split(".").every((part) => part !== "");
    const timer = setTimeout(() => onChange(complete ? JSON.stringify({ [field]: { [operator]: parse(value) } }) : ""), 200);
    return () => clearTimeout(timer);
  }, [field, operator, value, onChange]);

  return (
    <div className="filter" role="group" aria-label="Filter">
      <input autoFocus aria-label="Field" placeholder="Field, such as balance" value={field} onChange={(event) => setField(event.target.value)} spellCheck={false} />
      <select aria-label="Condition" value={operator} onChange={(event) => setOperator(event.target.value)}>
        {OPERATORS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <input aria-label="Value" placeholder="Value" value={value} onChange={(event) => setValue(event.target.value)} spellCheck={false} />
    </div>
  );
}
