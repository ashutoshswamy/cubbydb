export const SITE = "https://cubbydb.ashutoshswamy.in";
export const TITLE = "CubbyDB: SQLite key-value database for Node.js";
export const DESCRIPTION = "A key-value database for Node.js that keeps your data in one SQLite file, with a browser app for searching and repairing it. Made for bots and small tools.";

export const REPO = "https://github.com/ashutoshswamy/cubbydb";
export const NPM = "https://www.npmjs.com/package/cubbydb";

export const MAKER = {
  name: "Ashutosh Swamy",
  url: "https://ashutoshswamy.in",
  links: [
    { name: "Website", text: "ashutoshswamy.in", url: "https://ashutoshswamy.in" },
    { name: "GitHub", text: "ashutoshswamy", url: "https://github.com/ashutoshswamy" },
    { name: "LinkedIn", text: "ashutoshswamy", url: "https://www.linkedin.com/in/ashutoshswamy" },
    { name: "X", text: "@ashutoshswamy_", url: "https://x.com/ashutoshswamy_" },
  ] as const,
};

/** For structured data. The same @id on every page tells search engines that it is one person. */
export const PERSON = {
  "@type": "Person",
  "@id": `${MAKER.url}/#person`,
  name: MAKER.name,
  url: MAKER.url,

  sameAs: MAKER.links.slice(1).map(({ url }) => url),
};
