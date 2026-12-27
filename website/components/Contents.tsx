import Link from "next/link";
import { DOCS, docUrl } from "@/lib/docs";
import { Band } from "./Band";
import { Cells } from "./Cells";

/** Every documentation page. */
export function Contents() {
  return (
    <Band name="contents" title="Find the page you need">
      <ul>
        {DOCS.map((doc) => (
          <li key={doc.slug}>
            <Link href={docUrl(doc)}>
              <Cells picture={doc.slug || "start"} />
              <strong>{doc.title}</strong>
              <span>{doc.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Band>
  );
}
