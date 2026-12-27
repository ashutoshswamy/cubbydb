import { GlobeAltIcon } from "@heroicons/react/24/outline";
import { FaGithub, FaLinkedin, FaXTwitter } from "react-icons/fa6";
import { MAKER } from "../../website/lib/site";

/** Heroicons has no company logos. These are from Font Awesome Free (CC BY 4.0). */
const ICONS = { Website: GlobeAltIcon, GitHub: FaGithub, LinkedIn: FaLinkedin, X: FaXTwitter };

/** Opens in a new tab, so unsaved changes stay, and without telling the site where Studio runs. */
export function Maker() {
  return (
    <div className="maker">
      <span>Made by {MAKER.name}</span>
      {MAKER.links.map(({ name, url }) => {
        const Icon = ICONS[name];
        return <a key={name} href={url} target="_blank" rel="noreferrer" aria-label={`${MAKER.name}: ${name}`} title={name}><Icon /></a>;
      })}
    </div>
  );
}
