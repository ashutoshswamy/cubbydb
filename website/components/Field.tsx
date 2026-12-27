"use client";

import { useEffect, useRef } from "react";
import { onTheme } from "@/lib/theme";

export const RAN = "cubbydb-ran";
const STEP = 16;
const SIZE = 9;
const LASTS = 1300;
/** How far the pointer lights the cells, and how long they keep drifting after it moved. */
const REACH = 130;
const AWAKE = 2500;

/** Smooth noise between 0 and 1, the same on every visit. */
function noise(x: number, y: number) {
  const at = (x: number, y: number) => { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n); };
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j].map((t) => t * t * (3 - 2 * t)) as [number, number];
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), v);
}

/** Cells behind the whole hero, faint where the text is. They drift while the pointer moves over them, then rest. A call in the console, or a press, sends a wave through them. */
export function Field() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current!;
    const hero = element.parentElement!;
    const context = element.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    /** `loud` is 1 in the open and close to 0 behind the text. */
    let cells: { x: number; y: number; side: number; loud: number }[] = [];
    let colors = ["", ""];
    let frame = 0;
    let last = 0;
    let wave = { x: 0, y: 0, began: -LASTS };
    let pointer = { x: 0, y: 0, moved: -AWAKE };
    /** 0 at rest, 1 while the pointer moves. */
    let life = 0;
    let drift = 0;

    const draw = (now: number) => {
      const passed = Math.min(50, now - last);
      last = now;
      life += ((now - pointer.moved < AWAKE ? 1 : 0) - life) * Math.min(1, passed / 350);
      drift += life * passed;
      const age = (now - wave.began) / LASTS;
      const front = age * element.clientWidth * 0.75;
      context.clearRect(0, 0, element.clientWidth, element.clientHeight);
      for (const { x, y, side, loud } of cells) {
        const amount = noise(x / 150 + drift / 9000, y / 110) * 0.75 + noise(x / 34, y / 34 + drift / 5000) * 0.25;
        const near = life * Math.max(0, 1 - Math.hypot(x - pointer.x, y - pointer.y) / REACH);
        const hit = age < 1 ? Math.max(0, 1 - Math.abs(Math.hypot(x - wave.x, y - wave.y) - front) / 90) * (1 - age) : 0;
        const alpha = Math.max(0, Math.min(0.8, (amount - 1.02 + side * 0.56) * 2.4)) + near * 0.55;
        if (alpha + hit < 0.05) continue;
        context.globalAlpha = Math.min(1, alpha + hit) * loud;
        context.fillStyle = colors[hit > 0.12 ? 1 : 0]!;
        context.beginPath();
        context.roundRect(x, y, SIZE, SIZE, 2);
        context.fill();
      }
      frame = age < 1 || life > 0.01 ? requestAnimationFrame(draw) : 0;
    };
    const redraw = () => { frame ||= requestAnimationFrame(draw); };
    const color = () => {
      const style = getComputedStyle(element);
      colors = [style.getPropertyValue("--cell"), style.getPropertyValue("--lit")];
      redraw();
    };
    const send = (x: number, y: number) => {
      if (still.matches) return;
      const box = element.getBoundingClientRect();
      wave = { x: x - box.x, y: y - box.y, began: performance.now() };
      redraw();
    };
    const run = (event: Event) => {
      const { x, y, width, height } = (event as CustomEvent<DOMRect>).detail;
      send(x + width / 2, y + height / 2);
    };
    const move = ({ clientX, clientY, pointerType }: PointerEvent) => {
      if (still.matches || pointerType !== "mouse") return;
      const box = element.getBoundingClientRect();
      pointer = { x: clientX - box.x, y: clientY - box.y, moved: performance.now() };
      redraw();
    };
    const press = ({ clientX, clientY }: PointerEvent) => send(clientX, clientY);

    const measure = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      const scale = devicePixelRatio;
      element.width = width * scale;
      element.height = height * scale;
      context.scale(scale, scale);
      const top = element.getBoundingClientRect().y;
      const text = [...hero.children].filter((child) => child !== element && !child.matches(".tray")).map((child) => child.getBoundingClientRect());
      const [left, right] = [Math.min(...text.map((box) => box.left)), Math.max(...text.map((box) => box.right))];
      const [above, below] = [Math.min(...text.map((box) => box.top)) - top, Math.max(...text.map((box) => box.bottom)) - top];
      cells = [];
      for (let y = 4; y < height; y += STEP)
        for (let x = (width % STEP) / 2; x < width; x += STEP) {
          // 1 at the edge of the text, more outside it. No edge shows, because the cells get louder bit by bit.
          const away = Math.hypot(((x - (left + right) / 2) / (right - left)) ** 2, ((y - (above + below) / 2) / (below - above)) ** 2) ** 0.5 * 2;
          const open = Math.min(1, Math.max(0, (away - 1.1) / 0.7));
          cells.push({ x, y, side: Math.max(0.66, Math.abs(x - width / 2) / (width / 2)), loud: 0.16 + 0.84 * open * open * (3 - 2 * open) });
        }
      redraw();
    });
    color();
    measure.observe(element);
    const stop = onTheme(color);
    window.addEventListener(RAN, run);
    hero.addEventListener("pointermove", move);
    element.addEventListener("pointerdown", press);
    return () => {
      cancelAnimationFrame(frame);
      measure.disconnect();
      stop();
      window.removeEventListener(RAN, run);
      hero.removeEventListener("pointermove", move);
      element.removeEventListener("pointerdown", press);
    };
  }, []);

  return <canvas ref={canvas} className="field" aria-hidden="true" />;
}
