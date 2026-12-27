import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Marked, type Token, type Tokens } from "marked";
import { highlight } from "./highlight";
import type { Item } from "./search";

/** In reading order. "" is /docs itself. Each one is a file in content/. `search` is the title and summary that search engines show. */
export const DOCS = [
  { slug: "", title: "Getting started", description: "Install CubbyDB, save your first value and look at it in Studio.", search: { title: "Install CubbyDB and save your first value in Node.js", description: "Install CubbyDB with npm, save your first value in a local SQLite file and open it in the browser. Needs Node.js 22.16 or newer and no build tools." } },
  { slug: "studio", title: "Studio", description: "Browse, search, filter and edit your data in the browser, alone or with accounts.", search: { title: "CubbyDB Studio: browse and edit a SQLite key-value database", description: "Open your CubbyDB database in the browser to search, filter and edit entries as JSON, restore earlier versions, and share access through accounts." } },
  { slug: "data", title: "Reading and writing", description: "Paths, tables, lists, filters and transactions.", search: { title: "Paths, tables, filters and transactions in Node.js", description: "How to read and write nested values with paths, separate data into tables, list and filter entries, and save several changes in one transaction." } },
  { slug: "history", title: "History and expiry", description: "Undo a change, restore an earlier value, or let a key disappear on its own.", search: { title: "Undo changes and set expiring keys in Node.js", description: "Bring back an earlier value after a mistake, even after a delete, and make keys such as login codes disappear by themselves after a set time." } },
  { slug: "caching", title: "Caching and limits", description: "Cache slow results, limit how often something happens, and store sessions or Keyv data.", search: { title: "Cache, rate limit and store Express sessions in SQLite", description: "Cache slow results with an expiry, limit requests per user, and keep express-session or Keyv data in one local SQLite file, without running Redis." } },
  { slug: "backup", title: "Backup and import", description: "Copy a database, move data as JSON, and switch from quick.db, Enmap, Keyv or lowdb.", search: { title: "Back up, export to JSON and move from quick.db or Enmap", description: "Copy a CubbyDB database while your app is running, export and import JSON or CSV, and bring over the data of quick.db, Enmap, Keyv or lowdb." } },
  { slug: "servers", title: "Postgres and MySQL", description: "Use the same methods on a database server, on serverless hosts, or in sync with a local file.", search: { title: "Use a Postgres or MySQL key-value store in Node.js", description: "Use the same key-value methods on Postgres or MySQL, run them on serverless hosts, or keep a local file in sync with your database server." } },
  { slug: "encryption", title: "Encryption", description: "Encrypt stored values, and know what stays readable.", search: { title: "Encrypt a SQLite key-value database in Node.js", description: "Encrypt stored values and their history with AES-256-GCM using one option, see what stays readable, and encrypt a database you already have." } },
  { slug: "reference", title: "Reference", description: "Every method, option, command, flag and error code.", search: { title: "API reference: methods, options, commands, errors", description: "Every CubbyDB method, constructor option, command line command, flag, environment variable and error code, each with a short explanation." } },
  { slug: "limits", title: "Limits", description: "What CubbyDB is not for, and what to know before you rely on it.", search: { title: "Limits: when not to use CubbyDB", description: "When Postgres is a better choice than CubbyDB, how several processes share one file, what slows large tables down, and how upgrades from 0.1 work." } },
] as const;

export type Doc = (typeof DOCS)[number];
export const docUrl = ({ slug }: Doc) => (slug ? `/docs/${slug}` : "/docs");

/** How the list beside the pages is divided, in the same reading order. */
export const GROUPS = [
  { name: "Start here", slugs: ["", "studio"] },
  { name: "Guides", slugs: ["data", "history", "caching", "backup", "servers", "encryption"] },
  { name: "Look it up", slugs: ["reference", "limits"] },
];

export interface Example {
  html: string;
  code: string;
  /** The language, or the file it belongs in. */
  label: string;
  terminal: boolean;
}

/** Text with the examples that belong to it, or one thing that needs the whole width. */
export type Row =
  | { type: "text"; html: string; examples: Example[]; examplesFirst: boolean }
  | { type: "wide"; html: string }
  | { type: "note"; html: string }
  | { type: "live" };

export interface Section {
  /** Only what stands above the first heading has none. */
  heading?: { id: string; text: string };
  rows: Row[];
}

const LABELS: Record<string, string> = { sh: "Terminal", js: "JavaScript", ts: "TypeScript", nginx: "Caddyfile", gitignore: ".gitignore" };

const marked = new Marked({
  renderer: {
    table(token) {
      const row = (cells: Tokens.TableCell[], tag: string) => `<tr>${cells.map((cell) => `<${tag}>${this.parser.parseInline(cell.tokens)}</${tag}>`).join("")}</tr>`;
      return `<div class="table" tabindex="0" role="region" aria-label="Table"><table><thead>${row(token.header, "th")}</thead><tbody>${token.rows.map((cells) => row(cells, "td")).join("")}</tbody></table></div>`;
    },
  },
});

const read = async ({ slug }: Doc) => marked.lexer(await readFile(join(process.cwd(), "content", `${slug || "start"}.md`), "utf8")).filter(({ type }) => type !== "space");
const isHeading = (token: Token): token is Tokens.Heading => token.type === "heading" && token.depth === 2;
const toHeading = ({ text }: Tokens.Heading) => ({ id: text.toLowerCase().replace(/[^\w\- ]/g, "").replaceAll(" ", "-"), text });

async function toExample({ text, lang = "" }: Tokens.Code): Promise<Example> {
  const [language = "", file] = lang.split(" ");
  return { html: await highlight(text, language), code: text, label: file ?? LABELS[language] ?? "Text", terminal: language === "sh" };
}

/** A page in sections. `<!-- live -->` becomes the recording of Studio. */
export async function loadDoc(doc: Doc): Promise<Section[]> {
  const sections: Section[] = [{ rows: [] }];
  for (const token of await read(doc)) {
    const { heading, rows } = sections.at(-1)!;
    const last = rows.at(-1);
    if (isHeading(token)) sections.push({ heading: toHeading(token), rows: [] });
    else if (token.type === "code") {
      const example = await toExample(token as Tokens.Code);
      if (last?.type === "text" && !(last.examplesFirst && last.html)) last.examples.push(example);
      else rows.push({ type: "text", html: "", examples: [example], examplesFirst: true });
    } else if (token.raw.trim() === "<!-- live -->") rows.push({ type: "live" });
    else if (token.type === "blockquote") rows.push({ type: "note", html: marked.parser((token as Tokens.Blockquote).tokens) });
    else if (token.type === "table" || /^<(picture|dl)/.test(token.raw)) rows.push({ type: "wide", html: marked.parser([token]) });
    // Text joins the row above it, unless that already has text and examples.
    else if (last?.type === "text" && (last.examples.length === 0 || (heading && last.examplesFirst))) last.html += marked.parser([token]);
    else rows.push({ type: "text", html: marked.parser([token]), examples: [], examplesFirst: false });
  }
  return sections.filter(({ heading, rows }) => heading || rows.length > 0);
}

const plain = (source: string) => source.replace(/<[^>]*>|```\w*|[`*|]/g, " ").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ").trim();

/** The headings of a page, and everything on it that search can find: the page, its sections and the rows of its tables. */
export async function outline(doc: Doc) {
  const url = docUrl(doc);
  const headings: { id: string; text: string }[] = [];
  const items: Item[] = [{ title: doc.title, page: "Page", url, text: doc.description }];
  let section = items[0]!;
  for (const token of await read(doc)) {
    if (isHeading(token)) {
      const heading = toHeading(token);
      headings.push(heading);
      items.push(section = { title: heading.text, page: doc.title, url: `${url}#${heading.id}`, text: "" });
    } else if (token.type === "table") {
      for (const [name, ...rest] of (token as Tokens.Table).rows) items.push({ title: name!.text.replaceAll("`", ""), page: doc.title, url: section.url, text: plain(rest[0]!.text) });
    } else section.text = `${section.text} ${plain(token.raw)}`.trim();
  }
  return { headings, items };
}
