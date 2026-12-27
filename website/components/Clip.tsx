"use client";

import { PauseIcon, PlayIcon } from "@heroicons/react/24/outline";
import { useEffect, useRef, useState } from "react";
import { onTheme, theme } from "@/lib/theme";
import { Shot } from "./Shot";

/** A recording of Studio. The still picture shows until it plays, and instead of it for visitors who prefer less motion. */
export function Clip({ name, alt, width, height, active }: { name: string; alt: string; width: number; height: number; active: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [wanted, setWanted] = useState(true);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) setWanted(false);
    const seen = new IntersectionObserver(([entry]) => setVisible(entry!.isIntersecting), { threshold: 0.35 });
    seen.observe(video.current!);
    return () => seen.disconnect();
  }, []);

  useEffect(() => {
    const element = video.current!;
    if (!(visible && active && wanted)) return element.pause();
    const play = () => {
      const file = `/studio/${name}-${theme()}.mp4`;
      if (element.getAttribute("src") !== file) { setStarted(false); element.src = file; }
      element.play().catch(() => {});
    };
    play();
    return onTheme(play);
  }, [visible, active, wanted, name]);

  return (
    <div className="clip">
      <Shot name="edit" alt={alt} width={width} height={height} />
      <video ref={video} muted loop playsInline preload="none" aria-hidden="true" width={width} height={height} data-hidden={!started || undefined}
        onPlaying={() => setStarted(true)} />
      <button aria-label={wanted ? "Pause the recording" : "Play the recording"} onClick={() => setWanted(!wanted)}>
        {wanted ? <PauseIcon /> : <PlayIcon />}
      </button>
    </div>
  );
}
