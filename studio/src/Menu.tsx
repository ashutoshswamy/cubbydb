import { EllipsisHorizontalIcon } from "@heroicons/react/24/outline";
import { useId, useRef, type ComponentType } from "react";

interface Props {
  label: string;
  items: { label: string; icon: ComponentType; danger?: boolean; onSelect(): void }[];
}

/** A native popover: it closes on Escape or an outside click, and cannot be clipped by the layout. */
export function Menu({ label, items }: Props) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const place = () => {
    const { bottom, right } = button.current!.getBoundingClientRect();
    popover.current!.style.top = `${bottom + 4}px`;
    popover.current!.style.right = `${document.documentElement.clientWidth - right}px`;
  };
  return (
    <>
      <button ref={button} className="icon" aria-label={label} title={label} popoverTarget={id} onClick={place}>
        <EllipsisHorizontalIcon />
      </button>
      <div ref={popover} id={id} className="menu" popover="auto">
        {items.map((item) => (
          <button
            key={item.label}
            className={item.danger ? "danger-text" : undefined}
            onClick={() => {
              // First, so that focus is back on the menu button when a dialog closes.
              popover.current!.hidePopover();
              item.onSelect();
            }}
          >
            <item.icon />
            {item.label}
          </button>
        ))}
      </div>
    </>
  );
}
