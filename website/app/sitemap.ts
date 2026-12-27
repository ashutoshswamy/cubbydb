import type { MetadataRoute } from "next";
import { DOCS, docUrl } from "@/lib/docs";
import { SITE } from "@/lib/site";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", ...DOCS.map(docUrl)].map((path) => ({ url: SITE + path }));
}
