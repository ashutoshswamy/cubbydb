/** Animates an element, unless the person asked for less motion. */
export function move(element: Element, keyframes: PropertyIndexedKeyframes, duration: number): void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  element.animate(keyframes, { duration, easing: "cubic-bezier(.16, 1, .3, 1)" });
}
