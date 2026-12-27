"use client";

import {
  AdjustmentsHorizontalIcon, ArchiveBoxIcon, BoltIcon, BookOpenIcon, ChevronDownIcon, ClockIcon, CodeBracketIcon, LockClosedIcon, RocketLaunchIcon, ServerStackIcon, WindowIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ComponentType } from "react";

interface Page {
  slug: string;
  url: string;
  title: string;
  headings: { id: string; text: string }[];
}

const ICONS: Record<string, ComponentType> = {
  "": RocketLaunchIcon, studio: WindowIcon, data: CodeBracketIcon, history: ClockIcon, caching: BoltIcon, backup: ArchiveBoxIcon,
  servers: ServerStackIcon, encryption: LockClosedIcon, reference: BookOpenIcon, limits: AdjustmentsHorizontalIcon,
};

/** The documentation pages, with the sections of the open one. */
export function Pages({ groups }: { groups: { name: string; pages: Page[] }[] }) {
  const path = usePathname();
  const [reading, setReading] = useState("");
  const current = groups.flatMap(({ pages }) => pages).find(({ url }) => url === path);

  // The section that crosses a line a little below the top is the one being read.
  useEffect(() => {
    setReading("");
    const seen = new IntersectionObserver((entries) => entries.forEach(({ isIntersecting, target }) => setReading((now) => isIntersecting ? target.id : now === target.id ? "" : now)), { rootMargin: "-25% 0px -75%" });
    document.querySelectorAll(".prose section").forEach((section) => seen.observe(section));
    return () => seen.disconnect();
  }, [path]);

  const list = groups.map(({ name, pages }) => (
    <div key={name}>
      <p className="group">{name}</p>
      <ul>
        {pages.map(({ slug, url, title, headings }) => {
          const Icon = ICONS[slug]!;
          return (
            <li key={url}>
              <Link href={url} aria-current={url === path ? "page" : undefined}><Icon />{title}</Link>
              {url === path && headings.length > 1 && (
                <ul>{headings.map(({ id, text }) => <li key={id}><a href={`#${id}`} aria-current={id === reading ? "location" : undefined}>{text}</a></li>)}</ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  ));
  return (
    <>
      <nav className="pages" aria-label="Documentation">{list}</nav>
      {/* The key closes the menu after moving to another page. A click on a section closes it too. */}
      <details key={path} className="pages-menu" onClick={(event) => (event.target as HTMLElement).closest("a") && event.currentTarget.removeAttribute("open")}>
        <summary>{current?.title}<ChevronDownIcon /></summary>
        <nav className="pages" aria-label="Documentation">{list}</nav>
      </details>
    </>
  );
}
