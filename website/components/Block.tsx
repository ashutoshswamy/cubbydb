import { CommandLineIcon, DocumentTextIcon } from "@heroicons/react/24/outline";
import type { Example } from "@/lib/docs";
import { Copy } from "./Copy";

/** An example, with what it is and a button to copy it. */
export function Block({ html, code, label, terminal }: Example) {
  const Icon = terminal ? CommandLineIcon : DocumentTextIcon;
  return (
    <figure className="block" data-terminal={terminal || undefined}>
      <figcaption><Icon />{label}<Copy text={code} label="Copy this code" /></figcaption>
      <div className="code" dangerouslySetInnerHTML={{ __html: html }} />
    </figure>
  );
}
