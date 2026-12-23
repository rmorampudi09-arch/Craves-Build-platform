"use client";

import { ArrowLeft, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { RuleForm } from "@/features/admin/advanced/components/rule-form";
import { errorText, staffCall, useStaffRight } from "@/features/admin/advanced/lib/advanced-admin";
import {
  chargeSchema, companiesSchema, companyBody, companySchema, ERASED_PERSON, isUuid, memberSchema, statementSchema, termsBody, termsText, termsToForm,
  type Company, type Statement, type TermsForm,
} from "@/features/admin/advanced/lib/office-meals";
import { partyOrderRule } from "@/features/admin/advanced/lib/rules";
import { dateText, weekDays } from "@/features/admin/coupons/lib/coupon-contract";
import { formatPaise } from "@/features/admin/fleet/lib/payout-contract";
import { button, Choice, danger, hint, input, label, primary, Section, StatusBadge, toggle } from "@/features/admin/shell/components/admin-form";

const PATH = "corporate-meals/admin";
type View = { name: "list" } | { name: "new" } | { name: "detail"; id: string };
const badge = (company: Company) => company.status === "SUSPENDED" ? { label: "Paused", tone: "paused" } as const
  : company.terms ? { label: "Active", tone: "live" } as const : { label: "Needs terms", tone: "draft" } as const;
const dayLabel = (day: string) => day.charAt(0) + day.slice(1, 3).toLowerCase();

function Notes({ error, message }: { error: string; message: string }) {
  return <>{error ? <p role="alert" className="text-sm font-semibold text-red-700">{error}</p> : null}
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}</>;
}

/** Runs one save at a time and keeps its outcome for <Notes>. */
function useSave() {
  const [state, setState] = useState({ busy: false, error: "", message: "" });
  const fail = (error: string) => setState({ busy: false, error, message: "" });
  const save = async (work: () => Promise<string>) => {
    setState({ busy: true, error: "", message: "" });
    try { const message = await work(); setState({ busy: false, error: "", message }); }
    catch (failure) { fail(errorText(failure)); }
  };
  return { ...state, fail, save };
}

export function AdminOfficeMeals() {
  const right = useStaffRight("officeMeals");
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [failed, setFailed] = useState("");
  const [view, setView] = useState<View>({ name: "list" });
  const load = useCallback(async () => {
    try { setCompanies(await staffCall(`${PATH}/companies`, companiesSchema)); setFailed(""); }
    catch (error) { setFailed(errorText(error)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Leaving a company reads the list again, so a "someone changed this" is gone when it is opened again.
  const back = () => { setView({ name: "list" }); void load(); };
  const saved = (company: Company) =>
    setCompanies(list => list?.some(item => item.id === company.id) ? list.map(item => item.id === company.id ? company : item) : [company, ...(list ?? [])]);

  const open = view.name === "detail" ? companies?.find(company => company.id === view.id) : undefined;
  if (view.name === "new" || open) return <section className="space-y-5">
    <button type="button" className={button} onClick={back}><ArrowLeft size={18} /> Companies</button>
    {open ? <>
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-bold">{open.name}</h2><StatusBadge status={badge(open)} />
        <span className="text-sm text-zinc-600">{open.members} of {open.seatLimit} seats used · {formatPaise(open.monthCommittedPaise)} this month</span></div>
      {right.note ? <p className="text-sm text-zinc-600">{right.note}</p> : null}
    </> : <h2 className="text-xl font-bold">New company</h2>}
    <CompanyForm company={open ?? null} canChange={right.canChange} onSaved={company => { saved(company); setView({ name: "detail", id: company.id }); }} />
    {open ? <><Terms company={open} canChange={right.canChange} onSaved={saved} />
      {right.canChange ? <Person company={open} onSaved={load} /> : null}
      <MonthStatement company={open} /></> : null}
  </section>;

  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-end gap-2 border-b border-zinc-200 pb-4">
      {right.note ? <p className="mr-auto text-sm text-zinc-600">{right.note}</p> : null}
      <button type="button" aria-label="Refresh companies" title="Refresh companies" className={button} onClick={() => { setCompanies(null); setFailed(""); void load(); }}><RefreshCw size={18} /></button>
      {right.canChange ? <button type="button" className={primary} onClick={() => setView({ name: "new" })}><Plus size={18} /> New company</button> : null}
    </div>
    {failed ? <p role="alert" className="text-sm font-semibold text-red-700">{failed}</p>
      : !companies ? <p role="status">Loading companies...</p> : companies.length === 0 ? <p className="text-sm text-zinc-600">No companies yet.</p>
      : <div className="overflow-x-auto rounded-xl border border-zinc-200"><table className="w-full min-w-[720px] text-left text-sm">
        <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-600"><tr>{["Company", "People", "Terms", "This month", "Status", ""].map(head => <th key={head} className="px-4 py-3 font-semibold">{head}</th>)}</tr></thead>
        <tbody>{companies.map(company => <tr key={company.id} className="border-t border-zinc-200 align-top">
          <td className="px-4 py-3 font-semibold">{company.name}</td><td className="px-4 py-3">{company.members} of {company.seatLimit}</td>
          <td className="px-4 py-3">{termsText(company.terms)}</td>
          <td className="px-4 py-3">{formatPaise(company.monthCommittedPaise)}{company.terms ? ` of ${formatPaise(company.terms.monthlyBudgetPaise)}` : ""}</td>
          <td className="px-4 py-3"><StatusBadge status={badge(company)} /></td>
          <td className="px-4 py-3"><button type="button" className={button} aria-label={`Open ${company.name}`} onClick={() => setView({ name: "detail", id: company.id })}>Open</button></td>
        </tr>)}</tbody></table></div>}
    {right.canChange ? <CancelPayment companies={companies ?? []} onDone={load} /> : null}
    <RuleForm rule={partyOrderRule} canChange={right.canChange} />
  </section>;
}

function CompanyForm({ company, canChange, onSaved }: { company: Company | null; canChange: boolean; onSaved: (company: Company) => void }) {
  const [name, setName] = useState(company?.name ?? "");
  const [seats, setSeats] = useState(company ? String(company.seatLimit) : "");
  const [status, setStatus] = useState<Company["status"]>(company?.status ?? "ACTIVE");
  const { busy, error, message, fail, save } = useSave();
  const submit = () => {
    const checked = companyBody(name, seats);
    if (!checked.ok) { fail(checked.error); return; }
    void save(async () => {
      onSaved(company
        ? await staffCall(`${PATH}/companies/${company.id}`, companySchema, "PUT", { ...checked.body, status, expectedVersion: company.version })
        : await staffCall(`${PATH}/companies`, companySchema, "POST", checked.body));
      return company ? "Saved." : "Company added. It pays for nothing until you save its terms.";
    });
  };
  return <form onSubmit={event => { event.preventDefault(); submit(); }}><Section title="Company" disabled={!canChange || busy}>
    <div className="grid gap-4 md:grid-cols-2">
      <label className={label}>Name<input className={input} maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <label className={label}>Seats<input className={input} inputMode="numeric" value={seats} onChange={event => setSeats(event.target.value)} /><span className={hint}>How many people can be in it, managers too.</span></label>
    </div>
    {company ? <div className="flex flex-wrap gap-4" role="radiogroup" aria-label="Company status">
      <Choice name="company-status" checked={status === "ACTIVE"} onChange={() => setStatus("ACTIVE")}>Active</Choice>
      <Choice name="company-status" checked={status === "SUSPENDED"} onChange={() => setStatus("SUSPENDED")}>Paused (it pays for no meals)</Choice></div> : null}
    {canChange ? <button type="submit" className={primary}>{busy ? "Saving..." : company ? "Save company" : "Add company"}</button> : null}
  </Section><Notes error={error} message={message} /></form>;
}

function Terms({ company, canChange, onSaved }: { company: Company; canChange: boolean; onSaved: (company: Company) => void }) {
  const [form, setForm] = useState(() => termsToForm(company.terms));
  const { busy, error, message, fail, save } = useSave();
  const field = (key: Exclude<keyof TermsForm, "mealDays">) => ({ className: input, value: form[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: event.target.value }) });
  const submit = () => {
    const checked = termsBody(form);
    if (!checked.ok) { fail(checked.error); return; }
    void save(async () => {
      onSaved(await staffCall(`${PATH}/companies/${company.id}/terms`, companySchema, "PUT", { terms: checked.body, expectedVersion: company.version }));
      return "Terms saved. They apply to meals ordered from now on.";
    });
  };
  return <form onSubmit={event => { event.preventDefault(); submit(); }}><Section title="Terms agreed with the company" disabled={!canChange || busy}>
    <div className="grid gap-4 md:grid-cols-3">
      <label className={label}>Company pays %<input inputMode="numeric" {...field("sharePercent")} /></label>
      <label className={label}>At most for one meal ₹<input inputMode="decimal" {...field("maxPerMeal")} /></label>
      <label className={label}>Meals a day for each person<input inputMode="numeric" {...field("mealsPerDay")} /><span className={hint}>1 to 5.</span></label>
      <label className={label}>Company budget for a month ₹<input inputMode="decimal" {...field("monthlyBudget")} /></label>
      <label className={label}>At most for one person in a month ₹ (optional)<input inputMode="decimal" {...field("memberCap")} /></label>
      <label className={label}>Days to pay after the month ends<input inputMode="numeric" {...field("paymentDays")} /><span className={hint}>0 to 120.</span></label>
    </div>
    <div className="space-y-1" role="group" aria-label="Meal days"><p className="text-sm font-medium">Days</p>
      <div className="flex flex-wrap gap-3">{weekDays.map(day => <Choice key={day} type="checkbox" checked={form.mealDays.includes(day)} onChange={() => setForm({ ...form, mealDays: toggle(form.mealDays, day) })}>{dayLabel(day)}</Choice>)}</div></div>
    <div className="grid max-w-md gap-4 md:grid-cols-2">
      <label className={label}>From (India time)<input type="time" {...field("windowStart")} /></label>
      <label className={label}>Until<input type="time" {...field("windowEnd")} /></label>
    </div>
    {canChange ? <button type="submit" className={primary}>{busy ? "Saving..." : "Save terms"}</button> : null}
  </Section><Notes error={error} message={message} /></form>;
}

function Person({ company, onSaved }: { company: Company; onSaved: () => Promise<void> }) {
  const [personId, setPersonId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"MEMBER" | "MANAGER">("MEMBER");
  const { busy, error, message, fail, save } = useSave();
  const submit = () => {
    if (!isUuid(personId)) { fail("Paste the person's account id from Find a customer."); return; }
    if (!displayName.trim()) { fail("Write the person's name."); return; }
    void save(async () => {
      const person = await staffCall(`${PATH}/companies/${company.id}/members/${personId.trim()}`, memberSchema, "PUT", { role, displayName: displayName.trim() });
      setPersonId(""); setDisplayName(""); await onSaved();
      return `${person.displayName} is now a ${person.role === "MANAGER" ? "manager" : "member"} of ${company.name}.`;
    });
  };
  return <form onSubmit={event => { event.preventDefault(); submit(); }}><Section title="Add a person or change their role" disabled={busy}>
    <div className="grid gap-4 md:grid-cols-2">
      <label className={label}>Account id (from Find a customer)<input className={`${input} font-mono`} value={personId} onChange={event => setPersonId(event.target.value)} /></label>
      <label className={label}>Name on the company&apos;s statement<input className={input} maxLength={60} value={displayName} onChange={event => setDisplayName(event.target.value)} /></label>
    </div>
    <div className="flex flex-wrap gap-4" role="radiogroup" aria-label="Role">
      <Choice name="company-role" checked={role === "MEMBER"} onChange={() => setRole("MEMBER")}>Member</Choice>
      <Choice name="company-role" checked={role === "MANAGER"} onChange={() => setRole("MANAGER")}>Manager (invites people and sees the statement)</Choice></div>
    <p className={hint}>Only the company&apos;s manager can take a member out. To take out a manager, change them to Member here first.</p>
    <button type="submit" className={primary}>{busy ? "Saving..." : "Save person"}</button>
  </Section><Notes error={error} message={message} /></form>;
}

function MonthStatement({ company }: { company: Company }) {
  const [month, setMonth] = useState(company.month);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [error, setError] = useState("");
  const complete = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  useEffect(() => {
    if (!complete) return;
    let current = true;
    staffCall(`${PATH}/companies/${company.id}/statement?month=${month}`, statementSchema)
      .then(answer => { if (current) setStatement(answer); }).catch(failure => { if (current) setError(errorText(failure)); });
    return () => { current = false; };
  }, [company.id, month, complete]);
  return <Section title="Monthly statement">
    <label className={`${label} max-w-xs`}>Month<input type="month" className={input} value={month} onChange={event => { setMonth(event.target.value); setStatement(null); setError(""); }} /></label>
    {error ? <Notes error={error} message="" /> : !complete ? <p className="text-sm text-zinc-600">Pick a month.</p> : !statement ? <p role="status">Loading the statement...</p> : <>
      <dl className="grid gap-3 text-sm sm:grid-cols-4">{[
        ["Company pays", formatPaise(statement.companySharePaise)], ["Food total", formatPaise(statement.subtotalPaise)],
        ["Meals", `${statement.meals}${statement.teamMeals ? ` + ${statement.teamMeals} team` : ""}`], ["Due", statement.dueDate ? dateText(statement.dueDate) : "No terms yet"],
      ].map(([name, value]) => <div key={name}><dt className="text-zinc-600">{name}</dt><dd className="text-lg font-bold">{value}</dd></div>)}</dl>
      {statement.people.length === 0 ? <p className="text-sm text-zinc-600">No paid meals this month.</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm">
          <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-600"><tr>{["Person", "Meals", "Team meals", "Company pays"].map(head => <th key={head} className="px-4 py-3 font-semibold">{head}</th>)}</tr></thead>
          <tbody>{statement.people.map(person => <tr key={person.personId} className="border-t border-zinc-200">
            <td className="px-4 py-3">{person.personId === ERASED_PERSON ? "Deleted accounts" : person.displayName}</td><td className="px-4 py-3">{person.meals}</td>
            <td className="px-4 py-3">{person.teamMeals}</td><td className="px-4 py-3 font-semibold">{formatPaise(person.companySharePaise)}</td></tr>)}</tbody></table></div>}
    </>}
  </Section>;
}

function CancelPayment({ companies, onDone }: { companies: Company[]; onDone: () => Promise<void> }) {
  const [chargeId, setChargeId] = useState("");
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const { busy, error, message, fail, save } = useSave();
  const ask = () => {
    if (!isUuid(chargeId)) { fail("Paste the full id of the company payment."); return; }
    if (!reason.trim()) { fail("Write why you cancel it."); return; }
    fail(""); setAsking(true);
  };
  const cancel = () => void save(async () => {
    setAsking(false);
    const charge = await staffCall(`${PATH}/charges/${chargeId.trim()}/void`, chargeSchema, "POST", { reason: reason.trim() });
    if (charge.status !== "VOIDED") return "This payment was already given back before. Nothing was changed.";
    setChargeId(""); setReason(""); await onDone();
    return `Cancelled. ${formatPaise(charge.companySharePaise)} is back in the budget of ${companies.find(company => company.id === charge.companyId)?.name ?? "the company"}.`;
  });
  return <form onSubmit={event => { event.preventDefault(); ask(); }}><Section title="Cancel a company payment" disabled={busy}>
    <p className="text-sm text-zinc-600">Gives the company&apos;s part of one meal back to its budget, for example when no real order is behind it. The order itself is not changed.</p>
    {asking ? <div role="alertdialog" aria-label="Confirm cancelling the payment" className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4">
      <p className="text-sm font-semibold">Cancel company payment <span className="font-mono">{chargeId.trim()}</span>? It leaves the company&apos;s statement and can&apos;t be brought back.</p>
      <div className="flex gap-2"><button type="button" className={danger} onClick={cancel}>Cancel the payment</button>
        <button type="button" className={button} autoFocus onClick={() => setAsking(false)}>Keep it</button></div></div> : <>
      <div className="grid gap-4 md:grid-cols-2">
        <label className={label}>Company payment id<input className={`${input} font-mono`} value={chargeId} onChange={event => setChargeId(event.target.value)} />
          <span className={hint}>No screen shows this id yet: ask the tech team for it.</span></label>
        <label className={label}>Why (kept in the record)<input className={input} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} /></label></div>
      <button type="submit" className={danger}>{busy ? "Cancelling..." : "Cancel payment"}</button></>}
  </Section><Notes error={error} message={message} /></form>;
}
