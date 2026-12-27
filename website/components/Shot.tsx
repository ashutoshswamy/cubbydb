interface Props {
  name: string;
  alt: string;
  width: number;
  height: number;
}

/** A Studio screenshot in the visitor's theme. Retake them with scripts/screenshots.mjs. */
export function Shot({ name, alt, width, height }: Props) {
  return (
    // The stylesheet hides one of them, and a hidden lazy picture is not downloaded.
    <span className="shot">
      {["light", "dark"].map((theme) => <img key={theme} className={theme} src={`/studio/${name}-${theme}.webp`} alt={alt} width={width} height={height} loading="lazy" />)}
    </span>
  );
}
