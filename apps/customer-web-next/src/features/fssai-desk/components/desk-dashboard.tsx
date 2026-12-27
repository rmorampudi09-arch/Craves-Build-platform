"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { axis, chefName, chefsCsv, deskChefsSchema, growth, indiaDate, isCompleted, stageCounts, statusWords, type DeskChef } from "../lib/desk-data";
import { card, DeskPage, field, light, muted } from "./desk-shell";

const RED = "#f62e18";
const pct = (value: number, of: number) => `${of ? (value / of) * 100 : 0}%`;
type Tab = "progress" | "ready" | "completed";

/** Every chef for the FSSAI agents: totals, three true-to-scale graphs that open the lists, and the two lists. */
export function DeskDashboard() {
  const [chefs, setChefs] = useState<DeskChef[] | null>(null);
  const [message, setMessage] = useState("Loading chefs…");
  const [tab, setTab] = useState<Tab>("progress");
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState(-1);
  const lists = useRef<HTMLElement>(null);
  const router = useRouter();

  useEffect(() => {
    void (async () => {
      const response = await fetch("/api/fssai/chefs", { cache: "no-store" });
      if (response.status === 401 || response.status === 403) return router.replace("/fssai");
      const parsed = response.ok ? deskChefsSchema.safeParse(await response.json().catch(() => null)) : null;
      if (!parsed?.success) return setMessage("The chef list is not available right now. Reload the page in a minute.");
      setChefs(parsed.data); setMessage("");
    })().catch(() => setMessage("We could not reach Craves. Check your connection and reload the page."));
  }, [router]);

  const all = useMemo(() => chefs ?? [], [chefs]);
  const completed = all.filter(isCompleted).length;
  const inProgress = all.length - completed;
  const weeks = useMemo(() => growth(all, new Date()), [all]);
  const stages = useMemo(() => stageCounts(all), [all]);
  const growthAxis = axis(Math.max(...weeks.map((week) => week.all), 0));
  const stageTop = axis(Math.max(...stages.map((stage) => stage.count), 0)).top;
  const needle = query.trim().toLowerCase();
  const readyCount = all.filter((chef) => chef.ready && !isCompleted(chef)).length;
  // A starred chef stays in In progress and also shows under Ready to start.
  const rows = all.filter((chef) => isCompleted(chef) === (tab === "completed") && (tab !== "ready" || chef.ready))
    .filter((chef) => !needle || `${chefName(chef)} ${chef.phoneNumber ?? ""} ${chef.kitchenName ?? ""}`.toLowerCase().includes(needle));

  function open(next: Tab) {
    setTab(next);
    lists.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }

  /** Stars or unstars a chef for every agent. The star changes at once and goes back if Craves could not save it. */
  async function star(chef: DeskChef) {
    const set = (ready: boolean) => setChefs((list) => list?.map((item) => item.identityId === chef.identityId ? { ...item, ready } : item) ?? null);
    set(!chef.ready);
    const response = await fetch(`/api/fssai/chefs/${chef.identityId}/ready`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ready: !chef.ready }) }).catch(() => null);
    if (response?.ok) return setMessage("");
    set(Boolean(chef.ready));
    setMessage("The star was not saved. Check your connection and try again.");
  }

  function downloadCsv() {
    const url = URL.createObjectURL(new Blob([chefsCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `craves-chefs-${tab === "completed" ? "completed" : tab === "ready" ? "ready-to-start" : "in-progress"}-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Stacked areas on a 600 × 200 box: completed at the bottom, in progress on top, both from zero.
  const x = (index: number) => (weeks.length > 1 ? (index / (weeks.length - 1)) * 600 : 0);
  const y = (value: number) => 200 - (value / growthAxis.top) * 200;
  const completedLine = weeks.map((week, index) => `${x(index)},${y(week.completed)}`);
  const allLine = weeks.map((week, index) => `${x(index)},${y(week.all)}`);
  function onMove(event: MouseEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(weeks.length - 1, Math.round(((event.clientX - box.left) / box.width) * (weeks.length - 1)))));
  }
  const tip = hover >= 0 ? weeks[hover] : null;
  const ring = 2 * Math.PI * 50;

  return <DeskPage>
    <div className="flex flex-col gap-2">
      <h1 className="text-[34px] font-bold leading-tight tracking-tight sm:text-[44px]">Chef applications</h1>
      <p className={`text-[17px] ${muted}`}>Every chef who has started on Craves, including chefs who have not finished registering.</p>
    </div>
    {message && <p role="status" className={card}>{message}</p>}
    {chefs && <>
      <div className="flex flex-wrap gap-5">
        <section aria-label="All chefs" className={`${card} flex min-w-0 flex-[1_1_380px] flex-col gap-5`}>
          <h2 className="text-xl font-bold">All chefs</h2>
          <div className="flex flex-wrap items-center gap-7">
            <div className="relative h-[190px] w-[190px] flex-none">
              <svg aria-hidden="true" viewBox="0 0 120 120" className="h-[190px] w-[190px] -rotate-90">
                <circle cx="60" cy="60" r="50" fill="none" stroke={RED} strokeWidth="12" onClick={() => open("progress")} className="cursor-pointer" />
                <circle cx="60" cy="60" r="50" fill="none" stroke="#ffffff" strokeWidth="12" strokeDasharray={`${all.length ? (completed / all.length) * ring : 0} ${ring}`} onClick={() => open("completed")} className="cursor-pointer" />
              </svg>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5">
                <span className="text-[52px] font-bold leading-none tracking-tight">{all.length}</span>
                <span className={`text-sm ${muted}`}>chefs</span>
              </div>
            </div>
            <div className="flex flex-[1_1_140px] flex-col gap-4">
              <button type="button" onClick={() => open("progress")} className="flex flex-col gap-0.5 rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f62e18]">
                <span className={`flex items-center gap-2 text-[15px] ${muted}`}><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-[#f62e18]" />In progress</span>
                <span className="flex items-baseline gap-2.5"><span className="text-[40px] font-bold tracking-tight text-[#f62e18]">{inProgress}</span><span className={`text-base ${muted}`}>{Math.round(all.length ? (inProgress / all.length) * 100 : 0)}% of all chefs</span></span>
              </button>
              <button type="button" onClick={() => open("completed")} className="flex flex-col gap-0.5 rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f62e18]">
                <span className={`flex items-center gap-2 text-[15px] ${muted}`}><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-white" />Completed</span>
                <span className="flex items-baseline gap-2.5"><span className="text-[40px] font-bold tracking-tight">{completed}</span><span className={`text-base ${muted}`}>{Math.round(all.length ? (completed / all.length) * 100 : 0)}% of all chefs</span></span>
              </button>
            </div>
          </div>
        </section>

        <section className={`${card} flex min-w-0 flex-[1.5_1_520px] flex-col gap-4`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2">
            <h2 className="text-xl font-bold">Growth, last 6 weeks</h2>
            <div className={`flex flex-wrap gap-x-4 gap-y-1 text-sm ${muted}`}>
              <span className="flex items-center gap-2"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-[#f62e18]" />In progress</span>
              <span className="flex items-center gap-2"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-white" />Completed</span>
            </div>
          </div>
          <div role="img" aria-label={`Total chefs grew from ${weeks[0]?.all ?? 0} to ${all.length} over 6 weeks; completed grew from ${weeks[0]?.completed ?? 0} to ${completed}.`} className="flex gap-2.5">
            <div aria-hidden="true" className="relative h-[200px] w-6 flex-none">
              {growthAxis.ticks.map((tick) => <span key={tick} className={`absolute right-0 translate-y-1/2 text-xs ${muted}`} style={{ bottom: pct(tick, growthAxis.top) }}>{tick}</span>)}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div onMouseMove={onMove} onMouseLeave={() => setHover(-1)} className="relative h-[200px] border-b border-white/50">
                {growthAxis.ticks.map((tick) => <div key={tick} aria-hidden="true" className="absolute inset-x-0 border-t border-white/10" style={{ bottom: pct(tick, growthAxis.top) }} />)}
                <svg aria-hidden="true" viewBox="0 0 600 200" preserveAspectRatio="none" className="absolute inset-0 h-[200px] w-full">
                  <polygon points={[...allLine, ...[...completedLine].reverse()].join(" ")} fill={RED} onClick={() => open("progress")} className="cursor-pointer" />
                  <polygon points={[...completedLine, "600,200", "0,200"].join(" ")} fill="#ffffff" onClick={() => open("completed")} className="cursor-pointer" />
                </svg>
                {tip && <>
                  <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 border-l border-white/70" style={{ left: pct(hover, weeks.length - 1) }} />
                  <div className="pointer-events-none absolute top-2 flex flex-col gap-0.5 whitespace-nowrap rounded-xl border border-white/35 bg-black px-3.5 py-2.5 text-[13px] leading-snug"
                    style={{ left: pct(hover, weeks.length - 1), transform: hover === 0 ? "translateX(8px)" : hover === weeks.length - 1 ? "translateX(calc(-100% - 8px))" : "translateX(-50%)" }}>
                    <strong className="text-sm">Week of {tip.label}</strong>
                    <span>Completed: {tip.completed}</span>
                    <span>In progress: {tip.inProgress}</span>
                  </div>
                </>}
              </div>
              <div aria-hidden="true" className={`flex justify-between text-xs ${muted}`}>{weeks.map((week) => <span key={week.label}>{week.label}</span>)}</div>
            </div>
          </div>
          <p className={`text-sm ${muted}`}>Total chefs at the end of each week, on a scale that starts at 0. Move the mouse over the graph to see the numbers for a date. Click the red area to open the In progress list, or the white area for Completed.</p>
        </section>
      </div>

      <section className={`${card} flex flex-col gap-5`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2">
          <h2 className="text-xl font-bold">Where chefs are now</h2>
          <p className={`text-sm ${muted}`}>Number of chefs at each step, all on one scale that starts at 0. Click a bar to open its list.</p>
        </div>
        <div className="flex flex-wrap gap-4">
          {stages.map((stage) => <button key={stage.key} type="button" title={`${stage.count} chefs: ${stage.label}`} onClick={() => open(stage.key === "completed" ? "completed" : "progress")}
            className="flex min-w-0 flex-[1_1_150px] flex-col gap-2.5 rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f62e18]">
            <span className="flex h-[110px] flex-col justify-end overflow-hidden rounded-xl bg-white/5">
              <span className="rounded-t-xl" style={{ height: pct(stage.count, stageTop), background: stage.key === "completed" ? "#ffffff" : RED }} />
            </span>
            <span className="text-3xl font-bold leading-none tracking-tight">{stage.count}</span>
            <span className={`text-sm leading-snug ${muted}`}>{stage.label}</span>
          </button>)}
        </div>
      </section>

      <section ref={lists} className={`${card} flex scroll-mt-4 flex-col gap-5`}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div role="group" aria-label="Choose a list" className="flex flex-wrap gap-1 rounded-[14px] bg-white/[0.08] p-1">
            {([["progress", `In progress (${inProgress})`], ["ready", `★ Ready to start (${readyCount})`], ["completed", `Completed (${completed})`]] as const).map(([key, words]) =>
              <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}
                className={`min-h-[44px] rounded-[10px] px-5 text-base font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f62e18] ${tab === key ? "bg-white text-black" : "text-white"}`}>{words}</button>)}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <button type="button" onClick={downloadCsv} disabled={rows.length === 0} className={`${light} disabled:opacity-50`}>Download CSV</button>
            <div className="flex min-w-[220px] flex-col gap-1.5">
              <label htmlFor="desk-search" className={`text-[13px] font-semibold ${muted}`}>Search by name, phone or kitchen</label>
              <input id="desk-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" className={`${field} h-11 text-base`} />
            </div>
          </div>
        </div>
        <p className={`text-[15px] leading-snug ${muted}`}>{tab === "progress"
          ? "Chefs who still have something pending: registration not finished, kitchen not fully set, or FSSAI number not yet given or verified. Open a chef to see everything they gave us."
          : tab === "ready" ? "Chefs an agent has starred as ready to start the FSSAI licence application. They also stay in In progress until they are marked completed. Click a star again to take it off."
          : "Chefs whose kitchen is fully set and whose FSSAI number is verified. Nothing more is needed from them."}</p>
        {rows.length === 0
          ? <p className="rounded-[14px] bg-white/[0.08] p-5 text-center text-base">{needle ? "No chefs match this search. Clear the search to see the full list." : tab === "progress" ? "No chef is in progress right now." : tab === "ready" ? "No chef is starred yet. Click the star beside a chef in In progress when they are ready to start." : "No chef is completed yet."}</p>
          : <div className="overflow-x-auto rounded-[14px] border border-white/15">
            <table className="w-full min-w-[1040px] border-separate border-spacing-0 text-left text-[15px]">
              <thead><tr>{["Chef", "Kitchen", "Status", "FSSAI number", tab === "completed" ? "Completed" : "Last active", "Details"].map((heading) =>
                <th key={heading} scope="col" className={`border-b border-white/15 bg-white/[0.08] px-4 py-3 text-[13px] font-semibold ${muted}`}>{heading}</th>)}</tr></thead>
              <tbody>{rows.map((chef) => <tr key={chef.identityId} className="hover:bg-white/5 [&:last-child>*]:border-b-0">
                <th scope="row" className="border-b border-white/15 px-4 py-3 font-normal">
                  <div className="flex items-center gap-2">
                    {!isCompleted(chef) && <button type="button" aria-pressed={Boolean(chef.ready)} onClick={() => void star(chef)}
                      aria-label={`${chefName(chef)}: ready to start the FSSAI licence`} title={chef.ready ? "Ready to start. Click to take the star off." : "Mark as ready to start the FSSAI licence"}
                      className={`flex h-11 w-11 flex-none items-center justify-center rounded-full text-[26px] leading-none hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f62e18] ${chef.ready ? "text-[#f62e18]" : "text-white/50"}`}>{chef.ready ? "★" : "☆"}</button>}
                    <div>
                      <Link href={`/fssai/desk/${chef.identityId}`} className="font-semibold">{chefName(chef)}</Link>
                      <div className={`text-sm ${muted}`}>{chef.phoneNumber ?? "Phone not saved"}</div>
                    </div>
                  </div>
                </th>
                <td className="border-b border-white/15 px-4 py-3">{chef.kitchenName ?? "Not entered yet"}<div className={`text-sm ${muted}`}>{chef.city ?? ""}</div></td>
                <td className="border-b border-white/15 px-4 py-3">
                  <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-white/[0.08] px-3.5 py-2 text-sm font-semibold">
                    <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full" style={{ background: isCompleted(chef) ? "#ffffff" : RED }} />{statusWords(chef)}
                  </span>
                </td>
                <td className="border-b border-white/15 px-4 py-3 tabular-nums">{chef.fssaiNumber ?? "Not given"}</td>
                <td className={`whitespace-nowrap border-b border-white/15 px-4 py-3 ${muted}`}>{indiaDate(tab === "completed" ? chef.completedAt : chef.lastActivityAt)}</td>
                <td className="border-b border-white/15 px-4 py-2"><Link href={`/fssai/desk/${chef.identityId}`} aria-label={`Open details of ${chefName(chef)}`} className={light}>Open</Link></td>
              </tr>)}</tbody>
            </table>
          </div>}
      </section>
    </>}
  </DeskPage>;
}
