"use client";

import { MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { search, type Item } from "@/lib/search";

/** Opens with / like the search in Studio, or with Ctrl or Command and K. */
export function Search({ items }: { items: Item[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const router = useRouter();
  const found = search(items, query);
  const open = () => {
    setQuery("");
    dialog.current!.showModal();
  };
  const close = () => dialog.current!.close();

  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => {
      const wanted = event.key === "/" ? !(event.target as HTMLElement).closest("input") : (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
      if (!wanted || dialog.current!.open) return;
      event.preventDefault();
      open();
    };
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  /** The arrows move through the box and the results. */
  const step = (event: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const stops = [...dialog.current!.querySelectorAll<HTMLElement>("input, a")];
    stops[Math.max(0, Math.min(stops.length - 1, stops.indexOf(document.activeElement as HTMLElement) + by))]!.focus();
  };

  return (
    <>
      <button className="find" onClick={open} aria-label="Search the docs" aria-keyshortcuts="/ Control+K Meta+K">
        <MagnifyingGlassIcon /><span>Search the docs</span><kbd>/</kbd>
      </button>
      <dialog ref={dialog} className="finder" aria-label="Search the docs" onKeyDown={step} onClick={(event) => event.target === event.currentTarget && close()}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!found[0]) return;
            close();
            router.push(found[0].url);
          }}
        >
          <MagnifyingGlassIcon />
          <input type="search" autoFocus aria-label="Search the docs" placeholder="A method, option or word" value={query} onChange={(event) => setQuery(event.target.value)} spellCheck={false} autoComplete="off" enterKeyHint="go" />
          <button type="button" onClick={close}>Close</button>
        </form>
        {found.length > 0 && (
          <ul>
            {found.map(({ title, page, url, text }) => (
              <li key={url + title}><Link href={url} onClick={close}><strong>{title}</strong><small>{page}</small><span>{text}</span></Link></li>
            ))}
          </ul>
        )}
        <p role="status" className={query.trim() && !found.length ? undefined : "hidden"}>
          {query.trim() && (found.length ? `${found.length} found` : `Nothing matches "${query.trim()}". Try one word, such as undo or port.`)}
        </p>
      </dialog>
    </>
  );
}
