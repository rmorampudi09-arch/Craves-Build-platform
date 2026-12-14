"use client";

import { ArrowLeft, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adminFetch } from "@/features/admin/shell/lib/admin-renewal";
import {
  adminCouponListSchema, adminCouponSchema, cardNetworks, codeBatchSchema, codePageSchema, couponToForm, dateText, discountKinds,
  discountText, dishOptionsSchema, emptyCouponForm, formToPromotion, kitchenOptionsSchema, paymentMethods, peoplePageSchema,
  problemText, redemptionPageSchema, redemptionSchema, rupees, statusLabel, timeText, weekDays, whoText,
  type AdminCoupon, type CouponForm, type CouponStatus, type DiscountKind, type Redemption,
} from "@/features/admin/coupons/lib/coupon-contract";

const button = "inline-flex items-center justify-center gap-2 rounded-md border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50";
const primary = `${button} border-zinc-900 bg-zinc-900 text-white`;
const danger = `${button} border-red-300 text-red-700`;
const input = "w-full rounded-md border border-zinc-300 px-3 py-2 text-sm disabled:bg-zinc-100 disabled:text-zinc-500";
const label = "flex flex-col gap-1 text-sm font-medium";
const hint = "text-xs font-normal text-zinc-600";
const TONE = {
  live: "bg-green-100 text-green-800", draft: "bg-zinc-100 text-zinc-700", paused: "bg-amber-100 text-amber-800",
  ended: "bg-zinc-200 text-zinc-600", waiting: "bg-sky-100 text-sky-800",
} as const;
const KIND_LABEL: Record<DiscountKind, string> = { FLAT: "₹ off", PERCENT: "% off", BUY_X_GET_Y: "Buy X get Y free", FREE_DELIVERY: "Free delivery" };
const DAY_LABEL: Record<string, string> = { MONDAY: "Mon", TUESDAY: "Tue", WEDNESDAY: "Wed", THURSDAY: "Thu", FRIDAY: "Fri", SATURDAY: "Sat", SUNDAY: "Sun" };
const FILTERS: { id: "LIVE" | "DRAFT" | "PAUSED" | "ENDED" | "ALL"; label: string }[] = [
  { id: "LIVE", label: "Live" }, { id: "DRAFT", label: "Drafts" }, { id: "PAUSED", label: "Paused" }, { id: "ENDED", label: "Ended" }, { id: "ALL", label: "All" },
];

type Kitchen = { id: string; name: string };
type View = { name: "list" } | { name: "form"; coupon: AdminCoupon | null } | { name: "detail"; id: string };

async function call(url: string, init?: RequestInit): Promise<unknown> {
  const response = await adminFetch(url, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(problemText(body, "Coupon request failed. Refresh and try again."));
  return body;
}
const send = (url: string, method: "POST" | "PUT", body: unknown) => call(url, { method, body: JSON.stringify(body) });
const errorText = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Nothing was changed.";
const shortId = (id: string) => id.replace(/-/g, "").slice(0, 8).toUpperCase();

function Badge({ coupon }: { coupon: AdminCoupon }) {
  const status = statusLabel(coupon);
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[status.tone]}`}>{status.label}</span>;
}

export function AdminCoupons() {
  const [coupons, setCoupons] = useState<AdminCoupon[] | null>(null);
  const [kitchens, setKitchens] = useState<Kitchen[]>([]);
  const [view, setView] = useState<View>({ name: "list" });
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try { setCoupons(adminCouponListSchema.parse(await call("/api/admin/coupons"))); }
    catch (error) { setCoupons([]); setMessage(errorText(error)); }
  }, []);
  useEffect(() => {
    void load();
    void call("/api/admin/coupons/kitchens").then(body => setKitchens(kitchenOptionsSchema.parse(body))).catch(() => setKitchens([]));
  }, [load]);
  const kitchenName = useCallback((id: string) => kitchens.find(kitchen => kitchen.id === id)?.name ?? `Kitchen ${shortId(id)}`, [kitchens]);

  const saved = (coupon: AdminCoupon, note: string) => {
    setCoupons(current => current ? [coupon, ...current.filter(item => item.id !== coupon.id)] : [coupon]);
    setMessage(note); setView({ name: "detail", id: coupon.id });
  };

  if (view.name === "form") {
    return <CouponFormView coupon={view.coupon} kitchens={kitchens} onCancel={() => setView(view.coupon ? { name: "detail", id: view.coupon.id } : { name: "list" })} onSaved={saved} />;
  }
  const open = view.name === "detail" ? coupons?.find(coupon => coupon.id === view.id) : undefined;
  if (open) {
    return <CouponDetail coupon={open} kitchenName={kitchenName} message={message} onBack={() => { setMessage(""); setView({ name: "list" }); }}
      onEdit={() => { setMessage(""); setView({ name: "form", coupon: open }); }} onChanged={saved} onMessage={setMessage} />;
  }
  return <CouponList coupons={coupons} kitchenName={kitchenName} message={message}
    onRefresh={() => { setMessage(""); setCoupons(null); void load(); }}
    onNew={() => { setMessage(""); setView({ name: "form", coupon: null }); }}
    onOpen={id => { setMessage(""); setView({ name: "detail", id }); }} />;
}

/* ---------- List ---------- */

function CouponList({ coupons, kitchenName, message, onRefresh, onNew, onOpen }: {
  coupons: AdminCoupon[] | null; kitchenName: (id: string) => string; message: string;
  onRefresh: () => void; onNew: () => void; onOpen: (id: string) => void;
}) {
  const [filter, setFilter] = useState<typeof FILTERS[number]["id"]>("LIVE");
  const [query, setQuery] = useState("");
  const all = useMemo(() => coupons ?? [], [coupons]);
  const live = all.filter(coupon => statusLabel(coupon).tone === "live" || statusLabel(coupon).tone === "waiting");
  const counts: Record<string, number> = {
    LIVE: live.length, DRAFT: all.filter(c => c.status === "DRAFT").length, PAUSED: all.filter(c => c.status === "PAUSED").length,
    ENDED: all.filter(c => c.status === "ENDED" || statusLabel(c).label === "Over").length, ALL: all.length,
  };
  const shown = all.filter(coupon => {
    const tone = statusLabel(coupon).tone;
    const inFilter = filter === "ALL" || (filter === "LIVE" ? tone === "live" || tone === "waiting" : filter === "ENDED" ? tone === "ended" : coupon.status === filter);
    const text = `${coupon.promotion.title} ${coupon.promotion.name} ${coupon.promotion.code ?? ""}`.toLowerCase();
    return inFilter && text.includes(query.trim().toLowerCase());
  });
  const tiles = [
    ["Live now", String(live.length)],
    ["Used (paid orders)", all.reduce((sum, c) => sum + c.confirmed, 0).toLocaleString("en-IN")],
    ["Given away or held", rupees(all.reduce((sum, c) => sum + c.committedPaise, 0))],
    ["Budget left, live coupons", rupees(live.reduce((sum, c) => sum + Math.max(0, c.promotion.totalBudgetPaise - c.committedPaise), 0))],
  ];

  return <section className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{tiles.map(([name, value]) =>
      <div key={name} className="rounded-xl border border-zinc-200 p-4"><p className="text-sm text-zinc-600">{name}</p><p className="mt-1 text-2xl font-bold">{coupons ? value : "…"}</p></div>)}</div>
    <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 pb-4">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Coupon status">{FILTERS.map(item =>
        <button key={item.id} type="button" role="tab" aria-selected={item.id === filter}
          className={`${button} rounded-full ${item.id === filter ? "border-zinc-900 bg-zinc-900 text-white" : ""}`} onClick={() => setFilter(item.id)}>
          {item.label}{item.id === "ALL" ? "" : ` ${counts[item.id]}`}</button>)}</div>
      <input aria-label="Search coupons" placeholder="Search a title or code" className={`${input} max-w-xs sm:ml-auto`} value={query} onChange={event => setQuery(event.target.value)} />
      <button type="button" aria-label="Refresh coupons" title="Refresh coupons" className={button} onClick={onRefresh}><RefreshCw size={18} /></button>
      <button type="button" className={primary} onClick={onNew}><Plus size={18} /> New coupon</button>
    </div>
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}
    {!coupons ? <p role="status">Loading coupons...</p> : shown.length === 0 ? <p className="text-sm text-zinc-600">No coupons here.</p> :
      <div className="overflow-x-auto rounded-xl border border-zinc-200">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-600"><tr>
            {["Coupon", "Discount", "Who and where", "Used", "Budget used", "Runs", "Status", ""].map(head => <th key={head} className="px-4 py-3 font-semibold">{head}</th>)}
          </tr></thead>
          <tbody>{shown.map(coupon => <tr key={coupon.id} className="border-t border-zinc-200 align-top">
            <td className="px-4 py-3"><p className="font-semibold">{coupon.promotion.title}</p>
              <p className="mt-1 flex flex-wrap gap-2 text-xs text-zinc-600">
                {coupon.promotion.code ? <span className="rounded border border-dashed border-zinc-400 px-1.5 font-mono font-semibold text-zinc-800">{coupon.promotion.code}</span>
                  : coupon.promotion.eligibility?.singleUseCodes ? <span>Single-use codes</span> : <span>Applies by itself</span>}
                {coupon.promotion.listed ? <span>In coupon list</span> : <span>Hidden from list</span>}</p></td>
            <td className="px-4 py-3">{discountText(coupon.promotion)}</td>
            <td className="px-4 py-3 text-zinc-700">{whoText(coupon.promotion, kitchenName)}</td>
            <td className="px-4 py-3 font-semibold">{coupon.confirmed}{coupon.reserved ? <span className="block text-xs font-normal text-zinc-600">{coupon.reserved} held</span> : null}</td>
            <td className="px-4 py-3">{rupees(coupon.committedPaise)} of {rupees(coupon.promotion.totalBudgetPaise)}</td>
            <td className="px-4 py-3 whitespace-nowrap">{dateText(coupon.promotion.startsAt)} – {dateText(coupon.promotion.endsAt)}</td>
            <td className="px-4 py-3"><Badge coupon={coupon} /></td>
            <td className="px-4 py-3"><button type="button" className={button} onClick={() => onOpen(coupon.id)}>Open</button></td>
          </tr>)}</tbody>
        </table>
      </div>}
    <p className="text-xs text-zinc-600">Coupons are never deleted, because past orders point to them. Pause one to stop it for a while, or end it for good.</p>
  </section>;
}

/* ---------- New or edit ---------- */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <fieldset className="space-y-4 rounded-xl border border-zinc-200 p-5"><legend className="px-1 text-base font-bold">{title}</legend>{children}</fieldset>;
}
function Choice({ checked, onChange, disabled, children, type = "radio", name }: {
  checked: boolean; onChange: () => void; disabled?: boolean; children: React.ReactNode; type?: "radio" | "checkbox"; name?: string;
}) {
  return <label className="flex items-center gap-2 text-sm"><input type={type} name={name} checked={checked} disabled={disabled} onChange={onChange} />{children}</label>;
}
const toggle = (values: string[], value: string) => values.includes(value) ? values.filter(item => item !== value) : [...values, value];

function CouponFormView({ coupon, kitchens, onCancel, onSaved }: {
  coupon: AdminCoupon | null; kitchens: Kitchen[]; onCancel: () => void; onSaved: (coupon: AdminCoupon, note: string) => void;
}) {
  const [form, setForm] = useState<CouponForm>(() => coupon ? couponToForm(coupon.promotion) : emptyCouponForm());
  const [dishes, setDishes] = useState<Record<string, { id: string; name: string }[]>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = Boolean(coupon?.activatedAt);
  const set = <K extends keyof CouponForm>(key: K, value: CouponForm[K]) => setForm(current => ({ ...current, [key]: value }));
  const dishKitchens = useMemo(() => form.allKitchens ? [] : form.kitchenIds, [form.allKitchens, form.kitchenIds]);

  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const id of dishKitchens) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      void call(`/api/admin/coupons/kitchens/${id}/dishes`).then(body => setDishes(current => ({ ...current, [id]: dishOptionsSchema.parse(body) })))
        .catch(() => setDishes(current => ({ ...current, [id]: [] })));
    }
  }, [dishKitchens]);

  const save = async (makeLive: boolean) => {
    const result = formToPromotion(form);
    if (!result.ok) { setError(result.error); return; }
    setBusy(true); setError("");
    try {
      let saved: AdminCoupon;
      if (!coupon) {
        saved = adminCouponSchema.parse(await send("/api/admin/coupons", "POST", result.promotion));
        if (makeLive) saved = adminCouponSchema.parse(await send(`/api/admin/coupons/${saved.id}`, "PUT", { promotion: saved.promotion, status: "ACTIVE", expectedVersion: saved.version }));
      } else {
        const status: CouponStatus = makeLive ? "ACTIVE" : coupon.status;
        saved = adminCouponSchema.parse(await send(`/api/admin/coupons/${coupon.id}`, "PUT", { promotion: result.promotion, status, expectedVersion: coupon.version }));
      }
      onSaved(saved, saved.status === "ACTIVE" ? "Saved. The coupon is live." : "Saved as a draft. Customers can't see it yet.");
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  };

  return <section className="space-y-5">
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={button} onClick={onCancel}><ArrowLeft size={18} /> {coupon ? "Back" : "Coupons"}</button>
      <div><h2 className="text-xl font-bold">{coupon ? `Edit ${coupon.promotion.code ?? coupon.promotion.title}` : "New coupon"}</h2>
        <p className="text-sm text-zinc-600">{coupon ? locked ? "This coupon has been live: only the title, description, list setting, end date, budget and total uses can change." : "Still a draft: everything can change." : "Saved as a draft first. Nothing reaches customers until you make it live."}</p></div>
    </div>
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-5">
        <Section title="1 · What customers see">
          <div className="grid gap-4 md:grid-cols-2">
            <label className={label}>Title in the app<input className={input} maxLength={80} value={form.title} onChange={e => set("title", e.target.value)} placeholder="₹50 off your first order" /><span className={hint}>Up to 80 characters.</span></label>
            <label className={label}>Name for staff only<input className={input} maxLength={80} value={form.name} onChange={e => set("name", e.target.value)} placeholder="Welcome offer, Dec" /><span className={hint}>Empty: same as the title.</span></label>
          </div>
          <label className={label}>Description (optional)<textarea className={input} rows={2} maxLength={300} value={form.description} onChange={e => set("description", e.target.value)} /></label>
          <label className={label}>Code<input className={`${input} max-w-xs font-mono uppercase`} maxLength={20} disabled={locked || form.singleUse} value={form.code} onChange={e => set("code", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} placeholder="WELCOME50" />
            <span className={hint}>4 – 20 capital letters or digits. Leave empty for an offer that applies by itself.</span></label>
          <Choice type="checkbox" checked={form.listed} onChange={() => set("listed", !form.listed)}>Show in the app&apos;s coupon list</Choice>
          <Choice type="checkbox" checked={form.singleUse} disabled={locked} onChange={() => setForm(f => ({ ...f, singleUse: !f.singleUse, code: "" }))}>Single-use codes instead (each code works once; you make them in a batch after saving)</Choice>
        </Section>

        <Section title="2 · Discount">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Discount kind">{discountKinds.map(kind =>
            <button key={kind} type="button" role="radio" aria-checked={form.kind === kind} disabled={locked}
              className={`${button} ${form.kind === kind ? "border-zinc-900 bg-zinc-900 text-white" : ""}`} onClick={() => set("kind", kind)}>{KIND_LABEL[kind]}</button>)}</div>
          <div className="grid gap-4 md:grid-cols-3">
            {form.kind === "FLAT" ? <label className={label}>Amount off ₹<input className={input} inputMode="decimal" disabled={locked} value={form.amountOff} onChange={e => set("amountOff", e.target.value)} /></label> : null}
            {form.kind === "PERCENT" ? <label className={label}>Percent off %<input className={input} inputMode="numeric" disabled={locked} value={form.percentOff} onChange={e => set("percentOff", e.target.value)} /></label> : null}
            {form.kind === "BUY_X_GET_Y" ? <>
              <label className={label}>Customer buys (dishes)<input className={input} inputMode="numeric" disabled={locked} value={form.buyQuantity} onChange={e => set("buyQuantity", e.target.value)} /></label>
              <label className={label}>Gets free (cheapest)<input className={input} inputMode="numeric" disabled={locked} value={form.freeQuantity} onChange={e => set("freeQuantity", e.target.value)} /></label>
            </> : null}
            {form.kind !== "FLAT" ? <label className={label}>{form.kind === "FREE_DELIVERY" ? "Delivery fee covered up to ₹" : "At most ₹ (optional)"}
              <input className={input} inputMode="decimal" disabled={locked} value={form.maxDiscount} onChange={e => set("maxDiscount", e.target.value)} /></label> : null}
            <label className={label}>Minimum order ₹<input className={input} inputMode="decimal" disabled={locked} value={form.minOrder} onChange={e => set("minOrder", e.target.value)} /></label>
          </div>
          {form.kind === "BUY_X_GET_Y" ? <p className={hint}>Pick the dishes in section 3. The cheapest of the chosen dishes are free.</p> : null}
          {form.kind === "FREE_DELIVERY" ? <p className="text-sm text-amber-800">Checkout can&apos;t take free-delivery coupons yet. Customers see it, but can&apos;t use it until that server work is done.</p> : null}
        </Section>

        <Section title="3 · Where it works">
          <div className="flex flex-wrap gap-4">
            <Choice name="kitchens" checked={form.allKitchens} disabled={locked} onChange={() => setForm(f => ({ ...f, allKitchens: true, kitchenIds: [], menuItemIds: [] }))}>All kitchens</Choice>
            <Choice name="kitchens" checked={!form.allKitchens} disabled={locked} onChange={() => set("allKitchens", false)}>Chosen kitchens</Choice>
          </div>
          {!form.allKitchens ? <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-zinc-200 p-3">
            {kitchens.length === 0 ? <p className={hint}>Kitchen list could not be loaded.</p> : kitchens.map(kitchen =>
              <Choice key={kitchen.id} type="checkbox" disabled={locked} checked={form.kitchenIds.includes(kitchen.id)}
                onChange={() => setForm(f => ({ ...f, kitchenIds: toggle(f.kitchenIds, kitchen.id), menuItemIds: f.menuItemIds.filter(id => !(dishes[kitchen.id] ?? []).some(d => d.id === id)) }))}>{kitchen.name}</Choice>)}
          </div> : null}
          {form.kind !== "FREE_DELIVERY" ? <div className="space-y-2">
            <p className="text-sm font-medium">Only these dishes {form.kind === "BUY_X_GET_Y" ? "(needed)" : "(optional)"}</p>
            {dishKitchens.length === 0 ? <p className={hint}>Choose kitchens above to pick dishes. None picked: every dish counts toward the minimum order.</p> :
              <div className="max-h-64 space-y-3 overflow-y-auto rounded-md border border-zinc-200 p-3">{dishKitchens.map(id =>
                <div key={id}><p className="text-xs font-semibold uppercase text-zinc-600">{kitchens.find(k => k.id === id)?.name ?? shortId(id)}</p>
                  {!dishes[id] ? <p className={hint}>Loading dishes...</p> : dishes[id].length === 0 ? <p className={hint}>No dishes found.</p> : dishes[id].map(dish =>
                    <Choice key={dish.id} type="checkbox" disabled={locked} checked={form.menuItemIds.includes(dish.id)} onChange={() => set("menuItemIds", toggle(form.menuItemIds, dish.id))}>{dish.name}</Choice>)}</div>)}</div>}
          </div> : null}
          <label className={label}>Only these areas (optional)<input className={input} disabled={locked} value={form.pincodes} onChange={e => set("pincodes", e.target.value)} placeholder="500081, 50003" />
            <span className={hint}>Pincode starts, 3 to 6 digits, with commas. Area coupons can&apos;t be used at checkout yet.</span></label>
        </Section>

        <Section title="4 · Who can use it">
          <div className="flex flex-wrap gap-4">
            <Choice name="audience" disabled={locked} checked={form.audience === "EVERYONE"} onChange={() => set("audience", "EVERYONE")}>Everyone</Choice>
            <Choice name="audience" disabled={locked} checked={form.audience === "NEW_CUSTOMERS"} onChange={() => set("audience", "NEW_CUSTOMERS")}>New customers (no paid order yet)</Choice>
            <Choice name="audience" disabled={locked} checked={form.audience === "LISTED_PEOPLE"} onChange={() => set("audience", "LISTED_PEOPLE")}>Only people I add (after saving)</Choice>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <label className={label}>Uses per customer<input className={input} inputMode="numeric" disabled={locked} value={form.perPerson} onChange={e => set("perPerson", e.target.value)} /></label>
            <label className={label}>Uses per customer per day (optional)<input className={input} inputMode="numeric" disabled={locked} value={form.perPersonDaily} onChange={e => set("perPersonDaily", e.target.value)} /></label>
            <label className={label}>Total uses (optional)<input className={input} inputMode="numeric" value={form.maxRedemptions} onChange={e => set("maxRedemptions", e.target.value)} /></label>
          </div>
        </Section>

        <Section title="5 · When (India time)">
          <div className="grid gap-4 md:grid-cols-2">
            <label className={label}>Starts<input type="datetime-local" className={input} disabled={locked} value={form.startsAt} onChange={e => set("startsAt", e.target.value)} /></label>
            <label className={label}>Ends<input type="datetime-local" className={input} value={form.endsAt} onChange={e => set("endsAt", e.target.value)} /></label>
          </div>
          <div className="space-y-1"><p className="text-sm font-medium">Days (optional)</p>
            <div className="flex flex-wrap gap-3">{weekDays.map(day => <Choice key={day} type="checkbox" disabled={locked} checked={form.days.includes(day)} onChange={() => set("days", toggle(form.days, day))}>{DAY_LABEL[day]}</Choice>)}</div>
            <p className={hint}>None picked: every day.</p></div>
          <div className="grid max-w-md gap-4 md:grid-cols-2">
            <label className={label}>From (optional)<input type="time" className={input} disabled={locked} value={form.fromTime} onChange={e => set("fromTime", e.target.value)} /></label>
            <label className={label}>Until<input type="time" className={input} disabled={locked} value={form.untilTime} onChange={e => set("untilTime", e.target.value)} /></label>
          </div>
        </Section>

        <Section title="6 · Payment and budget">
          <div className="flex flex-wrap gap-4">
            <Choice name="payment" disabled={locked} checked={form.anyPayment} onChange={() => set("anyPayment", true)}>Any payment</Choice>
            <Choice name="payment" disabled={locked} checked={!form.anyPayment} onChange={() => set("anyPayment", false)}>Only some payments</Choice>
          </div>
          {!form.anyPayment ? <div className="space-y-3 rounded-md border border-zinc-200 p-3">
            <div className="flex flex-wrap gap-3">{paymentMethods.map(method => <Choice key={method} type="checkbox" disabled={locked} checked={form.methods.includes(method)} onChange={() => set("methods", toggle(form.methods, method))}>{method === "NETBANKING" ? "Net banking" : method.charAt(0) + method.slice(1).toLowerCase()}</Choice>)}</div>
            <label className={label}>UPI apps (optional)<input className={input} disabled={locked} value={form.upiApps} onChange={e => set("upiApps", e.target.value)} placeholder="PHONEPE, GPAY" /></label>
            <div className="flex flex-wrap gap-3">{cardNetworks.map(network => <Choice key={network} type="checkbox" disabled={locked} checked={form.cardNetworks.includes(network)} onChange={() => set("cardNetworks", toggle(form.cardNetworks, network))}>{network}</Choice>)}</div>
            <label className={label}>Bank card number starts (optional)<input className={input} disabled={locked} value={form.cardBins} onChange={e => set("cardBins", e.target.value)} placeholder="4 to 8 digits each, with commas" /></label>
            <p className="text-sm text-amber-800">Payment coupons can&apos;t be used at checkout yet.</p>
          </div> : null}
          <div className="grid gap-4 md:grid-cols-2">
            <label className={label}>Total budget ₹<input className={input} inputMode="decimal" value={form.budget} onChange={e => set("budget", e.target.value)} /><span className={hint}>The coupon stops when this much has been given away.</span></label>
            <div className={label}>Who pays<p className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 font-normal">Craves</p><span className={hint}>Kitchen-paid coupons come later.</span></div>
          </div>
        </Section>

        {error ? <p role="alert" className="text-sm font-semibold text-red-700">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} disabled={busy} onClick={onCancel}>Cancel</button>
          {!coupon || coupon.status !== "ACTIVE" ? <button type="button" className={button} disabled={busy} onClick={() => void save(false)}>{coupon ? "Save" : "Save draft"}</button> : null}
          {!coupon || coupon.status === "DRAFT" || coupon.status === "ACTIVE" ? <button type="button" className={primary} disabled={busy} onClick={() => void save(true)}>
            {busy ? "Saving..." : coupon?.status === "ACTIVE" ? "Save" : "Save and make live"}</button> : null}
        </div>
      </div>
      <Preview form={form} />
    </div>
  </section>;
}

function Preview({ form }: { form: CouponForm }) {
  const result = formToPromotion(form);
  return <aside className="h-fit space-y-3 rounded-xl border border-zinc-200 p-5 xl:sticky xl:top-4">
    <p className="text-sm font-bold">How customers see it</p>
    <div className="space-y-2 rounded-2xl border border-green-700 p-4">
      <p className="font-bold">{form.title.trim() || "Title in the app"}</p>
      {result.ok ? <p className="text-sm text-green-800">{discountText(result.promotion)}</p> : <p className="text-sm text-zinc-500">Fill in the discount to see it.</p>}
      {form.singleUse ? <p className="text-xs text-zinc-600">Single-use code</p> : form.code ? <span className="inline-block rounded border border-dashed border-zinc-400 px-2 py-0.5 font-mono text-sm font-semibold">{form.code}</span> : <p className="text-xs text-zinc-600">Applies by itself</p>}
    </div>
    {form.description.trim() ? <p className="text-sm text-zinc-700">{form.description}</p> : null}
    {!result.ok ? <p className="text-xs text-zinc-600">Still to fill: {result.error}</p> : null}
    <p className="text-xs text-zinc-600">After it goes live, sections 2 – 5 lock. You can still change the title, description, end date and budget.</p>
  </aside>;
}

/* ---------- One coupon ---------- */

type Tab = "uses" | "people" | "codes";

function CouponDetail({ coupon, kitchenName, message, onBack, onEdit, onChanged, onMessage }: {
  coupon: AdminCoupon; kitchenName: (id: string) => string; message: string; onBack: () => void; onEdit: () => void;
  onChanged: (coupon: AdminCoupon, note: string) => void; onMessage: (note: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [tab, setTab] = useState<Tab>("uses");
  const terms = coupon.promotion;
  const tabs: { id: Tab; label: string }[] = [{ id: "uses", label: "Uses" }];
  if (terms.eligibility?.audience === "LISTED_PEOPLE") tabs.push({ id: "people", label: "Customers on the list" });
  if (terms.eligibility?.singleUseCodes) tabs.push({ id: "codes", label: "Single-use codes" });

  const changeStatus = async (status: CouponStatus, note: string) => {
    setBusy(true); onMessage("");
    try {
      onChanged(adminCouponSchema.parse(await send(`/api/admin/coupons/${coupon.id}`, "PUT", { promotion: terms, status, expectedVersion: coupon.version })), note);
      setConfirmEnd(false);
    } catch (error) { onMessage(errorText(error)); }
    finally { setBusy(false); }
  };

  return <section className="space-y-5">
    <button type="button" className={button} onClick={onBack}><ArrowLeft size={18} /> Coupons</button>
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-bold">{terms.title}</h2><Badge coupon={coupon} /></div>
        <p className="text-sm text-zinc-700">
          {terms.code ? <span className="mr-2 rounded border border-dashed border-zinc-400 px-1.5 font-mono font-semibold">{terms.code}</span> : null}
          {discountText(terms)} · {whoText(terms, kitchenName)} · {terms.perPersonLimit} use{terms.perPersonLimit === 1 ? "" : "s"} each · {dateText(terms.startsAt)} – {dateText(terms.endsAt)}</p>
        <p className="text-xs text-zinc-600">Staff name: {terms.name}{terms.listed ? " · in the app's coupon list" : " · hidden from the coupon list"}</p>
      </div>
      {coupon.status !== "ENDED" ? <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} onClick={onEdit}>Edit</button>
        {coupon.status === "DRAFT" || coupon.status === "PAUSED" ? <button type="button" className={primary} disabled={busy} onClick={() => void changeStatus("ACTIVE", "The coupon is live.")}>{coupon.status === "DRAFT" ? "Make live" : "Resume"}</button> : null}
        {coupon.status === "ACTIVE" ? <button type="button" className={button} disabled={busy} onClick={() => void changeStatus("PAUSED", "Paused. Customers can't use it until you resume it.")}>Pause</button> : null}
        <button type="button" className={danger} disabled={busy} onClick={() => setConfirmEnd(true)}>End coupon</button>
      </div> : null}
    </div>
    {confirmEnd ? <div role="alertdialog" className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4">
      <p className="text-sm font-semibold">End {terms.code ?? terms.title} for good? Customers can&apos;t use it again and it can&apos;t be restarted. Past orders keep their discount.</p>
      <div className="flex gap-2"><button type="button" className={danger} disabled={busy} onClick={() => void changeStatus("ENDED", "Ended. Customers can no longer use it.")}>{busy ? "Ending..." : "End coupon"}</button>
        <button type="button" className={button} disabled={busy} onClick={() => setConfirmEnd(false)}>Keep it</button></div>
    </div> : null}
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
      ["Used (paid orders)", String(coupon.confirmed), ""],
      ["Held at checkout now", String(coupon.reserved), "Released if not paid in time"],
      ["Given away or held", rupees(coupon.committedPaise), ""],
      ["Budget left", rupees(Math.max(0, terms.totalBudgetPaise - coupon.committedPaise)), `of ${rupees(terms.totalBudgetPaise)}`],
    ].map(([name, value, note]) => <div key={name} className="rounded-xl border border-zinc-200 p-4"><p className="text-sm text-zinc-600">{name}</p><p className="mt-1 text-2xl font-bold">{value}</p>{note ? <p className="text-xs text-zinc-600">{note}</p> : null}</div>)}</div>
    <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-3" role="tablist">{tabs.map(item =>
      <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={`${button} rounded-full ${tab === item.id ? "border-zinc-900 bg-zinc-900 text-white" : ""}`} onClick={() => setTab(item.id)}>{item.label}</button>)}</div>
    {tab === "uses" ? <Uses coupon={coupon} /> : tab === "people" ? <People coupon={coupon} /> : <Codes coupon={coupon} />}
  </section>;
}

const USE_STATUS: Record<Redemption["status"], string> = { RESERVED: "Held", CONFIRMED: "Paid", RELEASED: "Given back", VOIDED: "Cancelled by staff" };

function Uses({ coupon }: { coupon: AdminCoupon }) {
  const [items, setItems] = useState<Redemption[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [filter, setFilter] = useState<"ALL" | Redemption["status"]>("ALL");
  const [cancel, setCancel] = useState<{ id: string; reason: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (after?: string) => {
    try {
      const page = redemptionPageSchema.parse(await call(`/api/admin/coupons/${coupon.id}/redemptions${after ? `?cursor=${encodeURIComponent(after)}` : ""}`));
      setItems(current => after && current ? [...current, ...page.items] : page.items); setCursor(page.nextCursor ?? null);
    } catch (error) { setItems(current => current ?? []); setMessage(errorText(error)); }
  }, [coupon.id]);
  useEffect(() => { void load(); }, [load]);

  const [openedAt] = useState(() => Date.now());
  const lapsed = (use: Redemption) => use.status === "RESERVED" && use.expiresAt != null && Date.parse(use.expiresAt) < openedAt;
  const shown = (items ?? []).filter(use => filter === "ALL" || use.status === filter);
  const voidUse = async () => {
    if (!cancel || cancel.reason.trim().length < 5) return;
    setBusy(true); setMessage("");
    try {
      const updated = redemptionSchema.parse(await send(`/api/admin/coupons/redemptions/${cancel.id}/void`, "POST", { reason: cancel.reason.trim() }));
      setItems(current => current?.map(use => use.id === updated.id ? updated : use) ?? null); setCancel(null);
      setMessage("Use cancelled. The customer can use the coupon again; the money already given is not taken back.");
    } catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  };
  const download = () => {
    const rows = [["When", "Customer", "Order", "Order value", "Discount", "Status", "Code"],
      ...shown.map(use => [use.createdAt, use.personId, use.orderId ?? "", String(use.subtotalPaise / 100), String(use.discountPaise / 100), USE_STATUS[use.status], use.uniqueCode ?? ""])];
    const url = URL.createObjectURL(new Blob([rows.map(row => row.map(cell => `"${cell.replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" }));
    const link = document.createElement("a"); link.href = url; link.download = `${coupon.promotion.code ?? "coupon"}-uses.csv`; link.click(); URL.revokeObjectURL(url);
  };

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      {(["ALL", "CONFIRMED", "RESERVED", "RELEASED", "VOIDED"] as const).map(item => <button key={item} type="button" className={`${button} rounded-full ${filter === item ? "border-zinc-900 bg-zinc-900 text-white" : ""}`} onClick={() => setFilter(item)}>{item === "ALL" ? "All" : USE_STATUS[item]}</button>)}
      <button type="button" className={`${button} ml-auto`} disabled={!shown.length} onClick={download}>Download CSV</button>
    </div>
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}
    {!items ? <p role="status">Loading uses...</p> : shown.length === 0 ? <p className="text-sm text-zinc-600">No uses yet.</p> :
      <div className="overflow-x-auto rounded-xl border border-zinc-200"><table className="w-full min-w-[760px] text-left text-sm">
        <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-600"><tr>{["When", "Customer", "Order", "Order value", "Discount", "Status", ""].map(head => <th key={head} className="px-4 py-3 font-semibold">{head}</th>)}</tr></thead>
        <tbody>{shown.map(use => <tr key={use.id} className="border-t border-zinc-200 align-top">
          <td className="px-4 py-3 whitespace-nowrap">{timeText(use.createdAt)}</td>
          <td className="px-4 py-3 font-mono text-xs">{shortId(use.personId)}{use.uniqueCode ? <span className="block text-zinc-600">{use.uniqueCode}</span> : null}</td>
          <td className="px-4 py-3 font-mono text-xs">{use.orderId ? `#${shortId(use.orderId)}` : <span className="font-sans text-zinc-600">Not paid yet</span>}</td>
          <td className="px-4 py-3">{rupees(use.subtotalPaise)}</td>
          <td className="px-4 py-3 font-semibold">{rupees(use.discountPaise)}</td>
          <td className="px-4 py-3">{lapsed(use) ? "Lapsed" : USE_STATUS[use.status]}</td>
          <td className="px-4 py-3">{(use.status === "CONFIRMED" || (use.status === "RESERVED" && !lapsed(use))) ? <button type="button" className={danger} disabled={busy} onClick={() => setCancel({ id: use.id, reason: "" })}>Cancel use</button> : null}</td>
        </tr>)}</tbody></table></div>}
    {cancel ? <div className="space-y-2 rounded-xl border border-zinc-200 p-4">
      <label className={label} htmlFor="void-reason">Why cancel this use? (recorded with your account)
        <textarea id="void-reason" className={input} rows={2} maxLength={300} value={cancel.reason} onChange={e => setCancel({ ...cancel, reason: e.target.value })} /></label>
      <p className={hint}>The customer can use the coupon again; the money already given is not taken back.</p>
      <div className="flex gap-2"><button type="button" className={danger} disabled={busy || cancel.reason.trim().length < 5} onClick={() => void voidUse()}>{busy ? "Cancelling..." : "Cancel use"}</button>
        <button type="button" className={button} disabled={busy} onClick={() => setCancel(null)}>Keep it</button></div>
    </div> : null}
    {cursor ? <button type="button" className={button} onClick={() => void load(cursor)}>Load more</button> : null}
  </div>;
}

const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function People({ coupon }: { coupon: AdminCoupon }) {
  const [people, setPeople] = useState<{ personId: string; addedAt: string }[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (after?: string) => {
    try {
      const page = peoplePageSchema.parse(await call(`/api/admin/coupons/${coupon.id}/people${after ? `?cursor=${encodeURIComponent(after)}` : ""}`));
      setPeople(current => after && current ? [...current, ...page.items] : page.items); setCursor(page.nextCursor ?? null);
    } catch (error) { setPeople(current => current ?? []); setMessage(errorText(error)); }
  }, [coupon.id]);
  useEffect(() => { void load(); }, [load]);
  const change = async (add: string[], remove: string[]) => {
    setBusy(true); setMessage("");
    try {
      await send(`/api/admin/coupons/${coupon.id}/people`, "POST", { add, remove });
      setText(""); setMessage(add.length ? `Added ${add.length}.` : "Removed."); await load();
    } catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  };
  const ids = [...new Set(text.match(UUID_TEXT) ?? [])].slice(0, 500);
  return <div className="space-y-3">
    <label className={label}>Add customers by account id (from Find a customer), one per line
      <textarea className={`${input} font-mono`} rows={3} value={text} onChange={e => setText(e.target.value)} /></label>
    <button type="button" className={primary} disabled={busy || ids.length === 0 || coupon.status === "ENDED"} onClick={() => void change(ids, [])}>Add {ids.length || ""} to the list</button>
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}
    {!people ? <p role="status">Loading the list...</p> : people.length === 0 ? <p className="text-sm text-zinc-600">Nobody on the list yet.</p> :
      <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200">{people.map(person => <li key={person.personId} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
        <span className="font-mono text-xs">{person.personId}</span><span className="text-zinc-600">added {dateText(person.addedAt)}</span>
        <button type="button" className={danger} disabled={busy || coupon.status === "ENDED"} onClick={() => void change([], [person.personId])}>Remove</button></li>)}</ul>}
    {cursor ? <button type="button" className={button} onClick={() => void load(cursor)}>Load more</button> : null}
  </div>;
}

function Codes({ coupon }: { coupon: AdminCoupon }) {
  const [codes, setCodes] = useState<{ code: string; used: boolean; reserved: boolean; createdAt: string }[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [count, setCount] = useState("100");
  const [prefix, setPrefix] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (after?: string) => {
    try {
      const page = codePageSchema.parse(await call(`/api/admin/coupons/${coupon.id}/codes${after ? `?cursor=${encodeURIComponent(after)}` : ""}`));
      setCodes(current => after && current ? [...current, ...page.items] : page.items); setCursor(page.nextCursor ?? null);
    } catch (error) { setCodes(current => current ?? []); setMessage(errorText(error)); }
  }, [coupon.id]);
  useEffect(() => { void load(); }, [load]);
  const download = (list: string[], name: string) => {
    const url = URL.createObjectURL(new Blob([["code", ...list].join("\n")], { type: "text/csv" }));
    const link = document.createElement("a"); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
  };
  const make = async () => {
    const amount = Number(count);
    if (!Number.isInteger(amount) || amount < 1 || amount > 1000 || !/^[A-Za-z0-9]{0,8}$/.test(prefix)) { setMessage("Make 1 to 1000 codes; the prefix is up to 8 letters or digits."); return; }
    setBusy(true); setMessage("");
    try {
      const batch = codeBatchSchema.parse(await send(`/api/admin/coupons/${coupon.id}/codes`, "POST", { count: amount, prefix: prefix.toUpperCase() || null }));
      download(batch.codes, `${prefix.toUpperCase() || "codes"}-${batch.codes.length}.csv`);
      setMessage(`Made ${batch.codes.length} codes and downloaded them. Each works once.`); await load();
    } catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  };
  return <div className="space-y-3">
    <div className="flex flex-wrap items-end gap-3">
      <label className={label}>How many<input className={`${input} w-28`} inputMode="numeric" value={count} onChange={e => setCount(e.target.value)} /></label>
      <label className={label}>Prefix (optional)<input className={`${input} w-40 font-mono uppercase`} maxLength={8} value={prefix} onChange={e => setPrefix(e.target.value.replace(/[^A-Za-z0-9]/g, ""))} placeholder="DIWALI" /></label>
      <button type="button" className={primary} disabled={busy || coupon.status === "ENDED"} onClick={() => void make()}>{busy ? "Making..." : "Make codes"}</button>
      {codes?.length ? <button type="button" className={button} onClick={() => download(codes.map(item => item.code), "codes.csv")}>Download shown codes</button> : null}
    </div>
    <p className={hint}>Each click makes a new batch. Anyone with an unused code can use it, so share them carefully.</p>
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}
    {!codes ? <p role="status">Loading codes...</p> : codes.length === 0 ? <p className="text-sm text-zinc-600">No codes yet.</p> :
      <ul className="grid gap-2 sm:grid-cols-3 xl:grid-cols-5">{codes.map(item => <li key={item.code} className="flex items-center justify-between rounded-md border border-zinc-200 px-3 py-2 text-sm">
        <span className="font-mono font-semibold">{item.code}</span><span className="text-xs text-zinc-600">{item.used ? "Used" : item.reserved ? "Held" : "Free"}</span></li>)}</ul>}
    {cursor ? <button type="button" className={button} onClick={() => void load(cursor)}>Load more</button> : null}
  </div>;
}
