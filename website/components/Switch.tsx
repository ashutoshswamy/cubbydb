"use client";

import { useState, type ReactNode } from "react";

interface Item {
  title: string;
  text: string;
  body: ReactNode;
}

/** A button for each item, and the picture or code of the chosen one. Small screens get all of them, one under the other. */
export function Switch({ items, className }: { items: Item[]; className: string }) {
  const [current, setCurrent] = useState(0);
  return (
    <ul className={`switch ${className}`}>
      {items.map(({ title, text, body }, index) => (
        <li key={title} data-current={index === current || undefined}>
          <h3>
            <button aria-pressed={index === current} onClick={() => setCurrent(index)}>
              {title}
              <span>{text}</span>
            </button>
          </h3>
          <div className="shown">{body}</div>
        </li>
      ))}
    </ul>
  );
}
