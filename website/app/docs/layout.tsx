import type { ReactNode } from "react";
import { Pages } from "@/components/Pages";
import { Search } from "@/components/Search";
import { DOCS, docUrl, GROUPS, outline } from "@/lib/docs";

export default async function DocsLayout({ children }: { children: ReactNode }) {
  const pages = await Promise.all(DOCS.map(async (doc) => ({ slug: doc.slug, url: docUrl(doc), title: doc.title, ...(await outline(doc)) })));
  const groups = GROUPS.map(({ name, slugs }) => ({
    name,
    pages: pages.filter(({ slug }) => slugs.includes(slug)).map(({ items: _, ...page }) => page),
  }));
  return (
    <div className="docs">
      <div className="rail">
        {/* ponytail: every page carries the whole index, about 16 KB of text. Fetch it on demand if the documentation grows a lot. */}
        <Search items={pages.flatMap(({ items }) => items)} />
        <Pages groups={groups} />
      </div>
      {children}
    </div>
  );
}
