import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@/features/fssai-desk/desk.css";

export const metadata: Metadata = { title: "FSSAI desk | Craves", robots: { index: false, follow: false } };

/** The FSSAI desk: for Craves' licence partner only, so it is kept out of search and has no customer navigation. */
export default function FssaiLayout({ children }: Readonly<{ children: ReactNode }>) {
  // The site makes headings black by default; on the black desk they are white.
  return <div className="fssai-desk [&_:is(h1,h2,h3)]:text-white">{children}</div>;
}
