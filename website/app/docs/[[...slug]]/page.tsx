import { ArrowLeftIcon, ArrowRightIcon, ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import type { Metadata } from "next";
import Link from "next/link";
import { Block } from "@/components/Block";
import { Cells } from "@/components/Cells";
import { Clip } from "@/components/Clip";
import { JsonLd } from "@/components/JsonLd";
import { DOCS, docUrl, loadDoc } from "@/lib/docs";
import { PERSON, SITE } from "@/lib/site";

interface Props {
  params: Promise<{ slug?: string[] }>;
}

export const dynamicParams = false;
export const generateStaticParams = () => DOCS.map(({ slug }) => ({ slug: slug ? [slug] : [] }));

const find = async (params: Props["params"]) => {
  const { slug = [] } = await params;
  return DOCS.findIndex((doc) => doc.slug === slug.join("/"));
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const doc = DOCS[await find(params)]!;
  const { title, description } = doc.search;
  const images = [{ url: `/share/${doc.slug || "start"}.png`, width: 1200, height: 630, alt: `CubbyDB documentation: ${doc.title}` }];
  return {
    // The layout adds the name to titles that do not have it yet.
    title: title.includes("CubbyDB") ? { absolute: title } : title,
    description,
    alternates: { canonical: docUrl(doc) },
    openGraph: { type: "article", siteName: "CubbyDB", title, description, url: docUrl(doc), images },
  };
}

export default async function DocPage({ params }: Props) {
  const index = await find(params);
  const doc = DOCS[index]!;
  const [previous, next] = [DOCS[index - 1], DOCS[index + 1]];
  const sections = await loadDoc(doc);
  return (
    <main id="content">
      <header className="cover">
        <h1>{doc.title}</h1>
        <p>{doc.description}</p>
        <Cells picture={doc.slug || "start"} />
      </header>
      <article className="prose">
        {sections.map(({ heading, rows }, index) => {
          const title = heading && <h2><a href={`#${heading.id}`}>{heading.text}</a></h2>;
          return (
            <section key={index} id={heading?.id}>
              {rows[0]?.type !== "text" && title}
              {rows.map((row, index) => {
                if (row.type === "live") return <Clip key={index} name="live" alt="Studio with a list of entries and one entry open as JSON" width={2560} height={1440} active />;
                if (row.type === "wide") return <div key={index} dangerouslySetInnerHTML={{ __html: row.html }} />;
                if (row.type === "note") return <div key={index} className="note"><ExclamationTriangleIcon /><div className="text" dangerouslySetInnerHTML={{ __html: row.html }} /></div>;
                const examples = row.examples.length > 0 && <div className="examples">{row.examples.map((example) => <Block key={example.code} {...example} />)}</div>;
                return (
                  <div key={index} className={examples && (row.html || heading) ? "pair" : undefined}>
                    {index === 0 && title}
                    {row.examplesFirst && examples}
                    {row.html && <div className="text" dangerouslySetInnerHTML={{ __html: row.html }} />}
                    {!row.examplesFirst && examples}
                  </div>
                );
              })}
            </section>
          );
        })}
      </article>
      <nav className="turn" aria-label="Previous and next page">
        {previous && <Link className="back" href={docUrl(previous)} rel="prev"><ArrowLeftIcon /><strong>{previous.title}</strong><span>{previous.description}</span></Link>}
        {next && <Link className="next" href={docUrl(next)} rel="next"><strong>{next.title}</strong><span>{next.description}</span><ArrowRightIcon /></Link>}
      </nav>
      <JsonLd data={[
        {
          "@type": "TechArticle", headline: doc.search.title, description: doc.search.description, url: SITE + docUrl(doc), inLanguage: "en",
          image: `${SITE}/share/${doc.slug || "start"}.png`, about: { "@id": `${SITE}/#software` }, isPartOf: { "@id": `${SITE}/#website` }, author: PERSON,
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [["CubbyDB", "/"], ["Documentation", "/docs"], ...(doc.slug ? [[doc.title, docUrl(doc)]] : [])]
            .map(([name, path], index) => ({ "@type": "ListItem", position: index + 1, name, item: SITE + path })),
        },
      ]} />
    </main>
  );
}
