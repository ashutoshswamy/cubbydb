"use client";

import { ArrowUturnLeftIcon, PlusIcon, ShieldCheckIcon, TrashIcon } from "@heroicons/react/24/outline";
import { useState, type MouseEvent } from "react";
import { nextItem, print, run, START, type Call } from "@/lib/store";
import { RAN } from "./Field";

/** A store with one entry. Every button makes one call, and the entry, its history and the result follow. */
export function Console() {
  const [store, setStore] = useState(START);
  const { value, past, last } = store;
  const item = nextItem(store);
  const call = (name: Call) => (event: MouseEvent) => {
    setStore((store) => run(store, name));
    window.dispatchEvent(new CustomEvent(RAN, { detail: event.currentTarget.getBoundingClientRect() }));
  };
  const lit = (part: string) => last.changed === part || last.changed === "ann" || undefined;
  return (
    <div className="tray">
      <div className="console" data-undone={last.call.includes("undo") || undefined} role="group" aria-label="Try CubbyDB">
        <div className="calls">
          <button onClick={call("add")}><PlusIcon />Add 100 coins</button>
          <button onClick={call("push")} disabled={!item}><ShieldCheckIcon />Give {item ? `a ${item}` : "an item"}</button>
          <button onClick={call("delete")} disabled={!value}><TrashIcon />Delete ann</button>
          <button onClick={call("undo")} disabled={!past.length}><ArrowUturnLeftIcon />Undo</button>
        </div>
        <p className="returned" aria-live="polite">
          <code>await {last.call}</code>
          <span>returns <code key={last.count} data-lit={last.count > 0 || undefined}>{last.returns}</code></span>
        </p>
        <div className="entry">
          <h2><code>ann</code></h2>
          {value ? (
            <>
              <p className="balance">
                <span>balance</span>
                {value.balance === undefined ? <b className="none">not set</b> : <b key={lit("balance") && last.count} data-lit={lit("balance")}>{value.balance}</b>}
              </p>
              <ul aria-label="items">{value.items?.map((name, index, { length }) => <li key={name} data-lit={(lit("items") && (index === length - 1 || last.changed === "ann")) || undefined}>{name}</li>)}</ul>
            </>
          ) : <p className="balance"><span>deleted</span><b className="none">undefined</b></p>}
        </div>
        <div className="kept">
          <h2>Earlier values</h2>
          {past.length ? <ol key={last.count}>{past.slice(0, 4).map(({ id, value }) => <li key={id}><code>{print(value)}</code></li>)}</ol> : <p>Change ann and what it was before shows up here.</p>}
        </div>
      </div>
    </div>
  );
}
