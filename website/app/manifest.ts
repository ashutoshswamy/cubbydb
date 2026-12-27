import type { MetadataRoute } from "next";
import { DESCRIPTION } from "@/lib/site";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CubbyDB",
    short_name: "CubbyDB",
    description: DESCRIPTION,
    start_url: "/",
    display: "browser",
    background_color: "#2355c4",
    theme_color: "#2355c4",
    icons: [{ src: "/icon.svg", type: "image/svg+xml", sizes: "any" }],
  };
}
