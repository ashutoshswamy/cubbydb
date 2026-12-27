import { BugAntIcon, GlobeAltIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { FaGithub, FaLinkedin, FaNpm, FaXTwitter } from "react-icons/fa6";
import { DOCS, docUrl } from "@/lib/docs";
import { MAKER, NPM, REPO } from "@/lib/site";

/** The pages that are not guides. */
const START = ["", "studio", "reference", "limits"];
const GROUPS = [
  { name: "Documentation", docs: DOCS.filter(({ slug }) => START.includes(slug)) },
  { name: "Guides", docs: DOCS.filter(({ slug }) => !START.includes(slug)) },
];

/** Heroicons has no company logos. These are from Font Awesome Free (CC BY 4.0). */
const ICONS = { Website: GlobeAltIcon, GitHub: FaGithub, LinkedIn: FaLinkedin, X: FaXTwitter };

const PROJECT = [
  { name: "Source", url: REPO, Icon: FaGithub },
  { name: "npm", url: NPM, Icon: FaNpm },
  { name: "Report a bug", url: `${REPO}/issues`, Icon: BugAntIcon },
];

export function Footer() {
  return (
    <footer>
      <div className="about">
        <Link className="brand" href="/">
          <img src="/icon.svg" alt="" width="24" height="24" />
          <span>CubbyDB</span>
        </Link>
        <p>A key-value database for Node.js that keeps your data in one SQLite file.</p>
      </div>
      {GROUPS.map(({ name, docs }) => (
        <nav key={name} aria-label={name}>
          <h2>{name}</h2>
          <ul>{docs.map((doc) => <li key={doc.slug}><Link href={docUrl(doc)}>{doc.title}</Link></li>)}</ul>
        </nav>
      ))}
      <nav aria-label="Project">
        <h2>Project</h2>
        <ul>{PROJECT.map(({ name, url, Icon }) => <li key={name}><a href={url}><Icon aria-hidden="true" />{name}</a></li>)}</ul>
      </nav>
      <nav aria-label="Developer">
        <h2>Developer</h2>
        <ul>
          {MAKER.links.map(({ name, url }) => {
            const Icon = ICONS[name];
            return <li key={name}><a href={url} rel="me"><Icon aria-hidden="true" />{name}</a></li>;
          })}
        </ul>
      </nav>
      <div className="legal">
        <p>Made by <a href={MAKER.url} rel="author">{MAKER.name}</a></p>
        <p>Free to use under the <a href="https://opensource.org/license/mit" rel="license">MIT licence</a></p>
      </div>
    </footer>
  );
}
