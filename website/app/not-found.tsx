import type { Metadata } from "next";
import Link from "next/link";
import { Contents } from "@/components/Contents";
import { Field } from "@/components/Field";
import { Missing } from "@/components/Missing";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main id="content" className="home">
      <section className="hero missing">
        <Field />
        <Missing />
        <h1>There is no page here</h1>
        <p>The address may be mistyped, or the page has moved.</p>
        <div className="actions"><Link className="primary" href="/">Go to the home page</Link></div>
      </section>
      <Contents />
    </main>
  );
}
