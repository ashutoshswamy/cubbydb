import { CalendarIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useState } from "react";

interface Props {
  /** As the date field shows it, or "" for never. */
  value: string;
  readOnly: boolean;
  onChange(value: string): void;
}

export function Expiry({ value, readOnly, onChange }: Props) {
  const [choosing, setChoosing] = useState(false);
  if (!value && !choosing) {
    return (
      <div className="expires">
        <span>Never expires</span>
        {!readOnly && <button className="quiet" onClick={() => setChoosing(true)}><CalendarIcon />Set expiry</button>}
      </div>
    );
  }
  return (
    <div className="expires">
      <label>
        Expires
        <input type="datetime-local" step="1" autoFocus={choosing} value={value} disabled={readOnly} onChange={(event) => onChange(event.target.value)} />
      </label>
      {!readOnly && (
        <button
          className="quiet"
          onClick={() => {
            setChoosing(false);
            onChange("");
          }}
        >
          <XMarkIcon />
          Never expire
        </button>
      )}
    </div>
  );
}
