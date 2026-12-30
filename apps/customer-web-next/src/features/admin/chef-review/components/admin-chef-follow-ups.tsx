"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { adminFetch } from "@/features/admin/shell/lib/admin-renewal";
import { callResult, followUpGroup, lastCall, parseFollowUpPage, stepWords, type FollowUpGroup, type FollowUpPage, type FollowUpPerson } from "@/features/admin/chef-review/lib/admin-chef-follow-up-contract";

const panel = "rounded-3xl border border-[#e5e7eb] bg-white p-6 text-[#1a1a1a] sm:p-7";
const plain = "min-h-[44px] rounded-xl border border-[#e5e7eb] bg-white px-4 text-[15px] font-semibold text-[#1a1a1a] disabled:opacity-50";
const cell = "border-b border-[#e5e7eb] px-4 py-3 align-top";
const GROUPS: [FollowUpGroup, string, string][] = [
  ["help", "Need help from us", "They told the assistant they are stuck. Call them."],
  ["queue", "Waiting for a first call", "Stopped midway, not rung yet."],
  ["unanswered", "No answer yet", "Rung, did not pick up. Tried again the next day."],
  ["talked", "Talked to", "Picked up and spoke with the assistant."],
  ["closed", "No more calls", "Said no, called three times, stopped, or submitted since."],
];
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const digits = (value: string | null) => (value ?? "").replace(/\D/g, "");

/**
 * Chefs who started the application and stopped: who the voice assistant rang, what each person said, and when the
 * next call is. The calls themselves are placed by user-chef-service; this page only reads them and can stop one person's.
 */
export function AdminChefFollowUps() {
  const [page, setPage] = useState<FollowUpPage | null>(null);
  const [message, setMessage] = useState("Loading follow-up calls…");
  const [group, setGroup] = useState<FollowUpGroup | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await adminFetch("/api/admin/chef-onboarding/applications/follow-ups", { cache: "no-store" }).catch(() => null);
    const loaded = response?.ok ? parseFollowUpPage(await response.json().catch(() => null)) : null;
    if (!loaded) return setMessage(response?.status === 403 ? "Chef onboarding administrator access is needed to open this page." : "Follow-up calls are not available right now. Try again in a minute.");
    setPage(loaded); setMessage("");
  }, []);
  useEffect(() => { void load(); }, [load]);

  const everyone = useMemo(() => page ? [...page.people, ...page.finished] : [], [page]);
  const counts = useMemo(() => Object.fromEntries(GROUPS.map(([key]) => [key, everyone.filter(item => followUpGroup(item) === key).length])), [everyone]);
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase(), number = digits(query);
    return everyone.filter(item => (!group || followUpGroup(item) === group)
      && (!words || (item.name ?? "").toLowerCase().includes(words) || (number.length >= 3 && digits(item.phoneNumber).includes(number))));
  }, [everyone, group, query]);

  async function change(item: FollowUpPerson) {
    setBusy(item.identityId); setError("");
    const response = await adminFetch(`/api/admin/chef-onboarding/follow-ups/${item.identityId}/${item.stopped ? "resume" : "stop"}`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    if (response?.ok) await load(); else setError(`That could not be saved for ${item.name ?? "this person"}. Try again.`);
    setBusy("");
  }

  if (!page) return <p role="status" className={panel}>{message}</p>;
  return <div className="flex flex-col gap-6">
    <p role="status" className={`${panel} text-base leading-normal`}>
      <strong className="font-bold">{page.active ? "Calls are on." : "Calls are off."}</strong>{" "}
      {page.active ? `The assistant rings one person at a time, ${page.window}, in Telugu, Hindi or English. Nobody is rung more than once a day or three times in all, and never again after they say no.`
        : "Nobody is being rung. People who stopped midway are listed below so you can call them yourself."}
    </p>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{GROUPS.map(([key, label, hint]) => {
      const on = group === key;
      return <button key={key} type="button" aria-pressed={on} onClick={() => setGroup(on ? null : key)}
        className={`rounded-2xl border p-4 text-left ${on ? "border-[#1a1a1a] bg-[#1a1a1a] text-white" : "border-[#e5e7eb] bg-white text-[#1a1a1a]"}`}>
        <span className={`block text-[34px] font-bold leading-none tabular-nums ${key === "help" && counts[key] && !on ? "text-[#f62e18]" : ""}`}>{counts[key]}</span>
        <span className="mt-2 block text-[15px] font-semibold">{label}</span>
        <span className={`mt-1 block text-[13px] leading-snug ${on ? "text-white" : "text-[#6b6b6b]"}`}>{hint}</span>
      </button>;
    })}</div>
    <section className={`${panel} flex flex-col gap-4`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-[22px] font-bold tracking-tight">{group ? GROUPS.find(([key]) => key === group)![1] : "Everyone"} <span className="font-normal text-[#6b6b6b]">({shown.length})</span></h2>
        <label className="flex min-w-0 flex-[0_1_320px] flex-col gap-1.5 text-[13px] font-semibold">Find by name or mobile number
          <input type="search" value={query} onChange={event => setQuery(event.target.value)} className="h-[46px] w-full rounded-xl border border-[#e5e7eb] bg-white px-4 text-base font-normal text-[#1a1a1a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f62e18]" /></label>
      </div>
      {error && <p role="alert" className="rounded-xl border border-[#f62e18] px-4 py-3 text-[15px]">{error}</p>}
      {shown.length === 0 ? <p className="text-base text-[#6b6b6b]">{everyone.length === 0 ? "Nobody has stopped midway. Everyone who started has submitted." : "Nobody matches."}</p>
        : <div className="overflow-x-auto rounded-[14px] border border-[#e5e7eb]">
          <table className="w-full min-w-[860px] border-separate border-spacing-0 text-left text-[15px]">
            <thead><tr>{["Person", "Stopped at", "Calls and what they said", "Next call", ""].map((heading, index) => <th key={index} scope="col" className="border-b border-[#e5e7eb] bg-[#f1f3f5] px-4 py-3 text-[13px] font-semibold text-[#6b6b6b]">{heading || <span className="sr-only">Stop or allow calls</span>}</th>)}</tr></thead>
            <tbody>{shown.map(item => {
              const last = lastCall(item);
              return <tr key={item.identityId} className="[&:last-child>*]:border-b-0">
                <th scope="row" className={`${cell} font-normal`}>
                  <div className="font-semibold">{item.name ?? "Name not entered yet"}</div>
                  {item.phoneNumber ? <a className="tabular-nums underline" href={`tel:${item.phoneNumber}`}>{item.phoneNumber}</a> : <span className="text-[#6b6b6b]">No mobile number saved</span>}
                </th>
                <td className={cell}>{item.open ? stepWords(item.step) : "Submitted since the call"}
                  {item.open && item.lastActivityAt && <div className="text-sm text-[#6b6b6b]">Last active {when(item.lastActivityAt)}</div>}</td>
                <td className={cell}>{item.calls.length === 0 ? <span className="text-[#6b6b6b]">Not rung yet</span>
                  : <ol className="flex flex-col gap-2">{item.calls.map((entry, index) => <li key={index}>
                    <span className={entry === last && entry.outcome === "NEEDS_HELP" ? "font-semibold text-[#f62e18]" : "font-semibold"}>{callResult(entry)}</span>
                    <span className="text-[#6b6b6b]"> · {when(entry.placedAt)}</span>
                    {entry.feedback && <p className="mt-0.5 max-w-[52ch] leading-snug [overflow-wrap:anywhere]">{entry.feedback}</p>}
                  </li>)}</ol>}</td>
                <td className={cell}>{item.nextCallAt && item.open ? <>{item.note?.startsWith("In the queue") ? "Next in the queue" : when(item.nextCallAt)}</> : <span className="text-[#6b6b6b]">{item.open ? item.note ?? "No call planned" : "None"}</span>}</td>
                <td className={`${cell} py-2`}>{item.open && <button type="button" disabled={busy !== ""} onClick={() => void change(item)} className={plain}
                  aria-label={`${item.stopped ? "Allow calls to" : "Stop calls to"} ${item.name ?? item.phoneNumber ?? "this person"}`}>{busy === item.identityId ? "Saving…" : item.stopped ? "Allow calls" : "Stop calls"}</button>}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      <p className="text-sm leading-normal text-[#6b6b6b]">What they said is written by the assistant at the end of each call, in English. Calls are not recorded. A person leaves the calling list as soon as they submit.</p>
    </section>
  </div>;
}
