"use client";

import Link from "next/link";
import { useEffect } from "react";
import { reportPageError } from "@/shared/utils/report-page-error";

/** Shown when the root layout itself crashes, where app/error.tsx cannot run. Inline styles: the layout's CSS may not have loaded. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => reportPageError(error), [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", padding: 16, textAlign: "center", fontFamily: "system-ui, sans-serif", color: "#1A1A1A" }}>
        <main style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 22 }}>This page didn’t load</h1>
          <p style={{ color: "#6B6B6B", lineHeight: 1.5 }}>Your cart, orders and payments are safe. Nothing was repeated or charged again.</p>
          <button
            type="button"
            onClick={reset}
            style={{ minHeight: 48, padding: "0 28px", border: 0, borderRadius: 999, background: "#F62E18", color: "#fff", fontSize: 19, fontWeight: 700 }}
          >
            Try again
          </button>
          <p><Link href="/home" style={{ color: "#1A1A1A", fontWeight: 700 }}>Go to home</Link></p>
        </main>
      </body>
    </html>
  );
}
