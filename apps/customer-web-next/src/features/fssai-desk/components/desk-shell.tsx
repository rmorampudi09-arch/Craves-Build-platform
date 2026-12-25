"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

/** Shared looks of the FSSAI desk: black pages, Craves red for actions and for "in progress", white for "completed". */
export const card = "rounded-3xl border border-white/10 bg-white/[0.06] p-6 sm:p-7";
export const field = "h-[50px] w-full rounded-xl border border-white/15 bg-white/[0.08] px-4 text-[17px] text-white placeholder:text-white/55 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f62e18]";
export const primary = "inline-flex min-h-[54px] items-center justify-center rounded-[14px] bg-[#f62e18] px-7 text-[19px] font-bold text-white disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
export const quiet = "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-[15px] font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f62e18]";
export const light = "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-white px-4 text-[15px] font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f62e18]";
export const muted = "text-white/70";

export function Wordmark({ size = "text-[26px]" }: { size?: string }) {
  return <div className="flex items-baseline gap-3">
    <span className={`${size} font-bold tracking-tight text-[#f62e18]`}>Craves</span>
    <span className="text-[13px] font-semibold uppercase tracking-[0.1em] text-white/70">FSSAI desk</span>
  </div>;
}

/** The centred card of the sign-in and reset pages. */
export function EntryPage({ children }: { children: ReactNode }) {
  return <main className="flex min-h-screen flex-col items-center justify-center gap-7 bg-black px-5 py-12 text-white">
    <div className="flex flex-col items-center gap-1.5">
      <span className="text-[40px] font-bold tracking-tight text-[#f62e18]">Craves</span>
      <span className="text-[15px] font-semibold uppercase tracking-[0.08em] text-white/70">FSSAI desk</span>
    </div>
    <div className="w-full max-w-[420px] rounded-[22px] border border-white/10 bg-white/[0.06] px-8 py-9">{children}</div>
  </main>;
}

export function DeskPage({ children }: { children: ReactNode }) {
  const router = useRouter();
  /** Ends the Craves session and returns to the desk's sign-in page. */
  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    router.replace("/fssai");
  }
  return <div className="min-h-screen bg-black text-white">
    <header className="border-b border-white/10">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-6 py-3.5">
        <Wordmark />
        <button type="button" onClick={() => void signOut()} className={quiet}>Sign out</button>
      </div>
    </header>
    <main className="mx-auto flex max-w-[1240px] flex-col gap-7 px-6 pb-14 pt-10">{children}</main>
  </div>;
}

/** The backend's sentence when it sent one, else a plain fallback. */
export async function problem(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => null) as { message?: unknown } | null;
  return typeof body?.message === "string" && body.message ? body.message : fallback;
}
