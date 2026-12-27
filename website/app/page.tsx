import { CheckIcon, XMarkIcon } from "@heroicons/react/24/outline";
import type { Metadata } from "next";
import Link from "next/link";
import { Band } from "@/components/Band";
import { Cells } from "@/components/Cells";
import { Clip } from "@/components/Clip";
import { Console } from "@/components/Console";
import { Contents } from "@/components/Contents";
import { Copy } from "@/components/Copy";
import { Field } from "@/components/Field";
import { JsonLd } from "@/components/JsonLd";
import { Shot } from "@/components/Shot";
import { Switch } from "@/components/Switch";
import { highlight } from "@/lib/highlight";
import { SAMPLES } from "@/lib/samples";
import { DESCRIPTION, NPM, PERSON, REPO, SITE } from "@/lib/site";

export const metadata: Metadata = { alternates: { canonical: "/" } };

const VIEWS = [
  { name: "live", title: "Changes light up", text: "Whatever your app saves shows up in the list by itself, and in the entry you have open.", alt: "CubbyDB Studio: tables on the left, entries with a column for each field in the middle, and one entry open as JSON on the right" },
  { name: "conflict", title: "Two edits never overwrite each other", text: "If your app changes the entry you are editing, you see both versions and choose which to keep.", alt: "A dialog showing your version and the saved version of an entry side by side" },
  { name: "past", title: "Every entry keeps its history", text: "Open an earlier version, compare it and restore it.", alt: "An open entry with an earlier version unfolded below it and a button to restore it" },
  { name: "search", title: "Values line up in columns", text: "Common fields get a column of their own, and you can filter by any of them.", alt: "The list filtered to entries whose balance is at least 500" },
];

const STORES = [
  { name: "One local file", picture: "file", code: 'new CubbyDB({ path: "./cubby.sqlite" })', text: "Uses the SQLite built into Node.js. Nothing to compile, no server to run.", link: "", url: "" },
  { name: "Postgres or MySQL", picture: "servers", code: 'new RemoteDB({ url: "postgres://..." })', text: "The same methods on a database server, for several machines or hosts without a disk.", link: "Use a server", url: "/docs/servers" },
  { name: "Both, in sync", picture: "sync", code: "db.sync(remote)", text: "Work on a local file and exchange changes with a server when you are ready.", link: "How sync decides", url: "/docs/servers#sync" },
] as const;

const FITS = ["Bots", "Prototypes", "Small self-hosted tools"];
const UNFIT = ["Billing ledgers", "Heavily relational data", "Many writes per second from several servers"];

const size = { width: 2560, height: 1440 };

export default async function Home() {
  const samples = await Promise.all(SAMPLES.map(async ({ code, result, ...rest }) => ({ ...rest, code: await highlight(code, "js"), result: await highlight(result, "js") })));
  const stores = await Promise.all(STORES.map(async ({ code, ...rest }) => ({ ...rest, code: await highlight(code, "js") })));
  return (
    <main id="content" className="home">
      <section className="hero">
        <Field />
        <h1><span>Store data in one file.</span> <span>Fix it in your browser.</span></h1>
        <p className="pitch">CubbyDB is a key-value database for Node.js, with an app for searching and repairing what you saved.</p>
        <div className="actions">
          <Link className="primary" href="/docs">Get started</Link>
          <Copy text="npm install cubbydb" />
        </div>
        <Console />
      </section>

      <Band name="look" title="Watch your data while your app runs" text="Studio opens with one command and only runs on your machine.">
        <Switch className="views" items={VIEWS.map(({ name, title, text, alt }) => ({
          title, text,
          body: <div className={`picture ${name}`}>{name === "live" ? <Clip name="live" alt={alt} active {...size} /> : <Shot name={name} alt={alt} {...size} />}</div>,
        }))} />
      </Band>

      <Band name="lines" title="A few lines cover most of it">
        <Switch className="samples" items={samples.map(({ name, text, code, result }) => ({
          title: name, text,
          body: (
            <div className="tray">
              <div className="call">
                <div className="code" tabIndex={0} role="region" aria-label="Code" dangerouslySetInnerHTML={{ __html: code }} />
                <div className="result"><span>Returns</span><div dangerouslySetInnerHTML={{ __html: result }} /></div>
              </div>
            </div>
          ),
        }))} />
      </Band>

      <Band name="stores" title="Start with a file, move when you need to">
        <ul>
          {stores.map(({ name, picture, code, text, link, url }) => (
            <li key={name}>
              <Cells picture={picture} />
              <h3>{name}</h3>
              <p>{text}{link && <> <Link href={url}>{link}</Link></>}</p>
              <div dangerouslySetInnerHTML={{ __html: code }} />
            </li>
          ))}
        </ul>
      </Band>

      <Band name="fit" title="Does it fit your project?" text={<Link href="/docs/limits">Read the limits</Link>}>
        <div>
          <h3>Yes, for these</h3>
          <ul>{FITS.map((project) => <li key={project}><CheckIcon aria-hidden="true" />{project}</li>)}</ul>
        </div>
        <div>
          <h3>Use Postgres directly for these</h3>
          <ul>{UNFIT.map((project) => <li key={project}><XMarkIcon aria-hidden="true" />{project}</li>)}</ul>
        </div>
      </Band>

      <Contents />
      <JsonLd data={[
        { "@type": "WebSite", "@id": `${SITE}/#website`, name: "CubbyDB", url: SITE, description: DESCRIPTION, publisher: { "@id": PERSON["@id"] } },
        {
          "@type": "SoftwareApplication", "@id": `${SITE}/#software`, name: "CubbyDB", url: SITE, description: DESCRIPTION, image: `${SITE}/opengraph-image.png`,
          applicationCategory: "DeveloperApplication", operatingSystem: "macOS, Windows, Linux", softwareRequirements: "Node.js 22.16 or newer", downloadUrl: NPM, sameAs: [REPO, NPM],
          license: "https://opensource.org/license/mit", offers: { "@type": "Offer", price: 0, priceCurrency: "USD" }, author: { "@id": PERSON["@id"] },
        },
        PERSON,
      ]} />
    </main>
  );
}
