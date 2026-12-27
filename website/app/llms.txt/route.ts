import { DOCS, docUrl } from "@/lib/docs";
import { DESCRIPTION, MAKER, NPM, REPO, SITE } from "@/lib/site";

export const dynamic = "force-static";

/** An overview of the site for AI assistants: https://llmstxt.org */
export function GET() {
  const pages = DOCS.map((doc) => `- [${doc.title}](${SITE}${docUrl(doc)}): ${doc.description}`);
  return new Response(`# CubbyDB\n\n> ${DESCRIPTION}\n\nMade by ${MAKER.name} (${MAKER.url}). MIT licence.\n\n- Source code: ${REPO}\n- npm package: ${NPM}\n\n## Documentation\n\n${pages.join("\n")}\n`);
}
