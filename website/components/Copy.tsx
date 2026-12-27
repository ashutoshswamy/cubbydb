"use client";

import { CheckIcon, ClipboardIcon } from "@heroicons/react/24/outline";
import { useState } from "react";

/** Shows the text it copies, unless it has a label because the text is already beside it. */
export function Copy({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  return (
    <button className="copy" onClick={copy} aria-label={label ?? `Copy "${text}"`}>
      {!label && <code>{text}</code>}
      {copied ? <CheckIcon /> : <ClipboardIcon />}
      <span className="hidden" role="status">{copied && "Copied"}</span>
    </button>
  );
}
