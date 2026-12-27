"use client";

import { MoonIcon, SunIcon } from "@heroicons/react/24/outline";
import { useEffect, useSyncExternalStore } from "react";
import { choose, chosen, onTheme, show, theme } from "@/lib/theme";

/** Switches between light and dark. Until someone presses it, the site follows the device. */
export function Theme() {
  const label = useSyncExternalStore(onTheme, theme, () => "light") === "dark" ? "Light theme" : "Dark theme";

  useEffect(() => {
    // The colour of the browser's own bar, which otherwise follows the device.
    const bar = () => {
      const paper = getComputedStyle(document.documentElement).getPropertyValue("--paper");
      for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = paper;
    };
    const device = matchMedia("(prefers-color-scheme: dark)");
    const follow = () => { if (!chosen()) show(device.matches ? "dark" : "light"); };
    const stop = onTheme(bar);
    device.addEventListener("change", follow);
    // The device may have changed while the page was loading.
    follow();
    bar();
    return () => { device.removeEventListener("change", follow); stop(); };
  }, []);

  return (
    <button className="theme" aria-label={label} title={label} onClick={() => choose(theme() === "dark" ? "light" : "dark")}>
      <SunIcon className="sun" /><MoonIcon className="moon" />
    </button>
  );
}
