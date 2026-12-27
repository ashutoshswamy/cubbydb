import "@fontsource-variable/funnel-display";
import "@fontsource-variable/funnel-sans";
import "@fontsource-variable/geist-mono";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { FaGithub } from "react-icons/fa6";
import { DESCRIPTION, MAKER, REPO, SITE, TITLE } from "@/lib/site";
import { THEME_SCRIPT } from "@/lib/theme";
import { Footer } from "@/components/Footer";
import { Theme } from "@/components/Theme";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: TITLE, template: "%s | CubbyDB" },
  description: DESCRIPTION,
  applicationName: "CubbyDB",
  authors: [{ name: MAKER.name, url: MAKER.url }],
  creator: MAKER.name,
  openGraph: { url: "/", type: "website", siteName: "CubbyDB" },
  twitter: { card: "summary_large_image", creator: "@ashutoshswamy_" },
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fdfdff" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1320" },
  ],
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body>
        <a className="skip" href="#content">Skip to content</a>
        <header className="top">
          <Link className="brand" href="/">
            <img src="/icon.svg" alt="" width="24" height="24" />
            <span>CubbyDB</span>
          </Link>
          <nav aria-label="Site">
            <Link href="/docs">Docs</Link>
            <Link href="/docs/studio">Studio</Link>
            <Link href="/docs/reference">Reference</Link>
          </nav>
          <div className="side">
            <a className="repo" href={REPO} aria-label="CubbyDB on GitHub" title="CubbyDB on GitHub"><FaGithub aria-hidden="true" /></a>
            <Theme />
            <Link className="primary" href="/docs">Get started</Link>
          </div>
        </header>
        {children}
        <Footer />
      </body>
    </html>
  );
}
