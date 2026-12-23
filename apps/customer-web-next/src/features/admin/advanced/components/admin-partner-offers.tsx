"use client";

import { ArrowLeft, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { errorText, staffCall, useStaffRight } from "@/features/admin/advanced/lib/advanced-admin";
import { offerBody, offerToForm, partnerOfferSchema, partnerOffersSchema, type PartnerOffer } from "@/features/admin/advanced/lib/partner-offers";
import { dateText, statusLabel } from "@/features/admin/coupons/lib/coupon-contract";
import { button, danger, hint, input, label, primary, Section, StatusBadge } from "@/features/admin/shell/components/admin-form";

const PATH = "partner-offers/admin/offers";
type View = { name: "list" } | { name: "form"; offer: PartnerOffer | null } | { name: "detail"; id: string };
const badge = (offer: PartnerOffer) => statusLabel({ status: offer.status, promotion: offer });
const claims = (offer: PartnerOffer) => `${offer.claimedCount.toLocaleString("en-IN")}${offer.claimLimit == null ? "" : ` of ${offer.claimLimit.toLocaleString("en-IN")}`}`;

export function AdminPartnerOffers() {
  const right = useStaffRight("partnerOffers");
  const [offers, setOffers] = useState<PartnerOffer[] | null>(null);
  const [failed, setFailed] = useState("");
  const [view, setView] = useState<View>({ name: "list" });
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    try { setOffers(await staffCall(PATH, partnerOffersSchema)); setFailed(""); }
    catch (error) { setFailed(errorText(error)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const go = (next: View) => { setMessage(""); setView(next); };
  // Leaving an offer reads the list again, so a "someone changed this" is gone when it is opened again.
  const back = () => { go({ name: "list" }); void load(); };
  const saved = (offer: PartnerOffer, note: string) => {
    setOffers(list => list?.some(item => item.id === offer.id) ? list.map(item => item.id === offer.id ? offer : item) : [offer, ...(list ?? [])]);
    setView({ name: "detail", id: offer.id }); setMessage(note);
  };

  if (view.name === "form") return <OfferForm offer={view.offer} onCancel={back} onSaved={saved} />;
  const open = view.name === "detail" ? offers?.find(offer => offer.id === view.id) : undefined;
  if (open) return <OfferDetail offer={open} canChange={right.canChange} message={message} onBack={back} onEdit={() => go({ name: "form", offer: open })} onChanged={saved} />;

  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-end gap-2 border-b border-zinc-200 pb-4">
      {right.note ? <p className="mr-auto text-sm text-zinc-600">{right.note}</p> : null}
      <button type="button" aria-label="Refresh offers" title="Refresh offers" className={button} onClick={() => { setOffers(null); setFailed(""); void load(); }}><RefreshCw size={18} /></button>
      {right.canChange ? <button type="button" className={primary} onClick={() => go({ name: "form", offer: null })}><Plus size={18} /> New offer</button> : null}
    </div>
    {failed ? <p role="alert" className="text-sm font-semibold text-red-700">{failed}</p>
      : !offers ? <p role="status">Loading offers...</p> : offers.length === 0 ? <p className="text-sm text-zinc-600">No partner offers yet.</p>
      : <div className="overflow-x-auto rounded-xl border border-zinc-200"><table className="w-full min-w-[720px] text-left text-sm">
        <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-600"><tr>{["Offer", "Partner", "Runs", "Taken", "Status", ""].map(head => <th key={head} className="px-4 py-3 font-semibold">{head}</th>)}</tr></thead>
        <tbody>{offers.map(offer => <tr key={offer.id} className="border-t border-zinc-200 align-top">
          <td className="px-4 py-3 font-semibold">{offer.title}</td><td className="px-4 py-3">{offer.partnerName}</td>
          <td className="px-4 py-3 whitespace-nowrap">{dateText(offer.startsAt)} – {dateText(offer.endsAt)}</td><td className="px-4 py-3">{claims(offer)}</td>
          <td className="px-4 py-3"><StatusBadge status={badge(offer)} /></td>
          <td className="px-4 py-3"><button type="button" className={button} aria-label={`Open ${offer.title}`} onClick={() => go({ name: "detail", id: offer.id })}>Open</button></td>
        </tr>)}</tbody></table></div>}
  </section>;
}

function OfferForm({ offer, onCancel, onSaved }: { offer: PartnerOffer | null; onCancel: () => void; onSaved: (offer: PartnerOffer, note: string) => void }) {
  const [form, setForm] = useState(() => offerToForm(offer));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = (key: keyof typeof form) => ({ className: input, value: form[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { const { value } = event.target; setForm(current => ({ ...current, [key]: value })); } });
  const save = async () => {
    const checked = offerBody(form, offer?.version ?? null);
    if (!checked.ok) { setError(checked.error); return; }
    setBusy(true); setError("");
    try { onSaved(await staffCall(offer ? `${PATH}/${offer.id}` : PATH, partnerOfferSchema, offer ? "PUT" : "POST", checked.body), "Saved as a draft. Customers can't see it until you make it live."); }
    catch (failure) { setError(errorText(failure)); setBusy(false); }
  };
  return <form className="space-y-5" onSubmit={event => { event.preventDefault(); void save(); }}>
    <div className="flex flex-wrap items-center gap-3"><button type="button" className={button} onClick={onCancel}><ArrowLeft size={18} /> Partner offers</button>
      <div><h2 className="text-xl font-bold">{offer ? `Edit ${offer.title}` : "New partner offer"}</h2>
        <p className="text-sm text-zinc-600">Saved as a draft first. After it goes live it can only be paused or ended, not edited.</p></div></div>
    <Section title="1 · What customers see">
      <div className="grid gap-4 md:grid-cols-2">
        <label className={label}>Partner<input maxLength={80} {...field("partnerName")} /></label>
        <label className={label}>Title<input maxLength={120} {...field("title")} /></label>
      </div>
      <label className={label}>What the customer gets<textarea rows={3} maxLength={1000} {...field("description")} /></label>
      <label className={label}>The partner&apos;s terms<textarea rows={4} maxLength={2000} {...field("terms")} /></label>
    </Section>
    <Section title="2 · How they take it">
      <div className="grid gap-4 md:grid-cols-3">
        <label className={label}>Link<input inputMode="url" maxLength={500} placeholder="https://" {...field("linkUrl")} /></label>
        <label className={label}>Code (optional)<input maxLength={40} {...field("code")} /><span className={hint}>Shown only after the customer takes the offer.</span></label>
        <label className={label}>How many people can take it (optional)<input inputMode="numeric" {...field("claimLimit")} /><span className={hint}>Empty: no limit.</span></label>
      </div>
    </Section>
    <Section title="3 · When (India time)">
      <div className="grid gap-4 md:grid-cols-2">
        <label className={label}>Starts<input type="datetime-local" {...field("startsAt")} /></label>
        <label className={label}>Ends<input type="datetime-local" {...field("endsAt")} /><span className={hint}>At most 366 days after the start.</span></label>
      </div>
    </Section>
    {error ? <p role="alert" className="text-sm font-semibold text-red-700">{error}</p> : null}
    <div className="flex flex-wrap justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="submit" className={primary} disabled={busy}>{busy ? "Saving..." : "Save draft"}</button></div>
  </form>;
}

function OfferDetail({ offer, canChange, message, onBack, onEdit, onChanged }: {
  offer: PartnerOffer; canChange: boolean; message: string; onBack: () => void; onEdit: () => void; onChanged: (offer: PartnerOffer, note: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [error, setError] = useState("");
  const change = async (step: "activate" | "pause" | "end", note: string) => {
    setBusy(true); setError("");
    try { onChanged(await staffCall(`${PATH}/${offer.id}/${step}`, partnerOfferSchema, "POST", { expectedVersion: offer.version }), note); setConfirmEnd(false); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  };
  return <section className="space-y-5">
    <button type="button" className={button} onClick={onBack}><ArrowLeft size={18} /> Partner offers</button>
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-1"><div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-bold">{offer.title}</h2><StatusBadge status={badge(offer)} /></div>
        <p className="text-sm text-zinc-700">{offer.partnerName} · {dateText(offer.startsAt)} – {dateText(offer.endsAt)} · taken {claims(offer)}</p></div>
      {canChange && offer.status !== "ENDED" ? <div className="flex flex-wrap gap-2">
        {offer.status === "DRAFT" ? <button type="button" className={button} disabled={busy} onClick={onEdit}>Edit</button> : null}
        {offer.status === "ACTIVE" ? <button type="button" className={button} disabled={busy} onClick={() => void change("pause", "Paused. Customers can't take it until you resume it.")}>Pause</button>
          : <button type="button" className={primary} disabled={busy} onClick={() => void change("activate", "The offer is live from its start date.")}>{offer.status === "DRAFT" ? "Make live" : "Resume"}</button>}
        <button type="button" className={danger} disabled={busy} onClick={() => setConfirmEnd(true)}>End offer</button>
      </div> : null}
    </div>
    {confirmEnd ? <div role="alertdialog" aria-label="Confirm ending the offer" className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4">
      <p className="text-sm font-semibold">End {offer.title} for good? It can&apos;t be restarted. People who already took it keep their code.</p>
      <div className="flex gap-2"><button type="button" className={danger} disabled={busy} onClick={() => void change("end", "Ended. Customers can no longer take it.")}>{busy ? "Ending..." : "End offer"}</button>
        <button type="button" className={button} autoFocus disabled={busy} onClick={() => setConfirmEnd(false)}>Keep it</button></div>
    </div> : null}
    {error ? <p role="alert" className="text-sm font-semibold text-red-700">{error}</p> : null}
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}
    <dl className="space-y-3 rounded-xl border border-zinc-200 p-5 text-sm">{[["What the customer gets", offer.description], ["The partner's terms", offer.terms], ["Link", offer.linkUrl], ["Code", offer.code ?? "No code"]].map(([name, value]) =>
      <div key={name}><dt className="font-semibold">{name}</dt><dd className="whitespace-pre-line break-words">{value}</dd></div>)}</dl>
  </section>;
}
