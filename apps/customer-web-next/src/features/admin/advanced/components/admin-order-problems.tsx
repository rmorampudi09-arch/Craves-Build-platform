"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { RuleForm } from "@/features/admin/advanced/components/rule-form";
import { errorText, staffCall, StaffCallError, useStaffRight } from "@/features/admin/advanced/lib/advanced-admin";
import {
  categoryText, decisionBody, orderProblemSchema, orderProblemsSchema, PROBLEM_FILTERS, PROBLEM_LIMIT,
  type Decision, type DecisionForm, type OrderProblem, type ProblemStatus,
} from "@/features/admin/advanced/lib/order-problems";
import { reportDaysRule } from "@/features/admin/advanced/lib/rules";
import { formatPaise } from "@/features/admin/fleet/lib/payout-contract";
import { button, Choice, danger, hint, input, label, primary, StatusBadge } from "@/features/admin/shell/components/admin-form";
import { formatAdminTimestamp } from "@/features/admin/shell/lib/admin-navigation";
import { shortOrderNumber } from "@/shared/lib/order-number";

const TONE = { OPEN: "waiting", RESOLVED: "live", REJECTED: "ended", WITHDRAWN: "draft" } as const;
const filterLabel = (status: ProblemStatus) => PROBLEM_FILTERS.find(filter => filter.id === status)!.label;

export function AdminOrderProblems() {
  const right = useStaffRight("orderProblems");
  const [status, setStatus] = useState<ProblemStatus>("OPEN");
  const [problems, setProblems] = useState<OrderProblem[] | null>(null);
  const [failed, setFailed] = useState("");
  const [message, setMessage] = useState("");
  const [round, setRound] = useState(0);

  useEffect(() => {
    let current = true;
    staffCall(`trust/admin/disputes?status=${status}`, orderProblemsSchema)
      .then(list => { if (current) { setProblems(list); setFailed(""); } })
      .catch(error => { if (current) setFailed(errorText(error)); });
    return () => { current = false; };
  }, [status, round]);
  const show = (next: ProblemStatus) => { setStatus(next); setProblems(null); setFailed(""); setMessage(""); setRound(count => count + 1); };

  return <section className="space-y-5">
    <RuleForm rule={reportDaysRule} canChange={right.canChange} />
    <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 pb-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Which problems">{PROBLEM_FILTERS.map(filter =>
        <button key={filter.id} type="button" aria-pressed={filter.id === status}
          className={`${button} rounded-full ${filter.id === status ? "border-zinc-900 bg-zinc-900 text-white" : ""}`} onClick={() => show(filter.id)}>{filter.label}</button>)}</div>
      <button type="button" aria-label="Refresh problems" title="Refresh problems" className={`${button} sm:ml-auto`} onClick={() => show(status)}><RefreshCw size={18} /></button>
    </div>
    {right.note ? <p className="text-sm text-zinc-600">{right.note}</p> : null}
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}
    {failed ? <p role="alert" className="text-sm font-semibold text-red-700">{failed}</p>
      : !problems ? <p role="status">Loading problems...</p>
      : problems.length === 0 ? <p className="text-sm text-zinc-600">No problems here.</p>
      : <ul className="space-y-4">{problems.map(problem => <li key={problem.id}><Problem problem={problem} canDecide={right.canChange}
          onDecided={text => { setProblems(list => list?.filter(item => item.id !== problem.id) ?? null); setMessage(text); }}
          onStale={text => { setMessage(text); setRound(count => count + 1); }} /></li>)}</ul>}
    {problems && problems.length >= PROBLEM_LIMIT ? <p className="text-xs text-zinc-600">Only the oldest {PROBLEM_LIMIT} are shown.</p> : null}
  </section>;
}

function Problem({ problem, canDecide, onDecided, onStale }: {
  problem: OrderProblem; canDecide: boolean; onDecided: (text: string) => void; onStale: (text: string) => void;
}) {
  const [deciding, setDeciding] = useState(false);
  const number = `#${shortOrderNumber(problem.orderId)}`;
  return <article className="space-y-4 rounded-xl border border-zinc-200 p-5" aria-label={`Order ${number}`}>
    <div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-bold">{categoryText(problem.category)}</h2>
      <StatusBadge status={{ label: filterLabel(problem.status), tone: TONE[problem.status] }} />
      <span className="text-sm text-zinc-600">Order <span className="font-mono" title={problem.orderId}>{number}</span> · reported {formatAdminTimestamp(problem.createdAt)}</span></div>
    <dl className="grid gap-3 text-sm sm:grid-cols-3">{[
      ["Customer asks back", problem.claimedPaise == null ? "No amount given" : formatPaise(problem.claimedPaise)],
      ["Order total", formatPaise(problem.orderValuePaise)],
      ["Most that can be refunded", formatPaise(problem.refundablePaise)],
    ].map(([name, value]) => <div key={name}><dt className="text-zinc-600">{name}</dt><dd className="font-semibold">{value}</dd></div>)}</dl>
    <div className="grid gap-4 text-sm md:grid-cols-2">
      <div><h3 className="font-semibold">What the customer says</h3><p className="whitespace-pre-line break-words">{problem.description}</p></div>
      <div><h3 className="font-semibold">What the chef says</h3>{problem.chefStatement
        ? <><p className="whitespace-pre-line break-words">{problem.chefStatement}</p>{problem.chefRespondedAt ? <p className={hint}>{formatAdminTimestamp(problem.chefRespondedAt)}</p> : null}</>
        : <p className="text-zinc-600">The chef has not answered.</p>}</div>
    </div>
    {problem.decisionNote ? <div className="text-sm"><h3 className="font-semibold">Decision{problem.refundPaise ? `: refund ${formatPaise(problem.refundPaise)}` : ""}</h3>
      <p className="whitespace-pre-line break-words">{problem.decisionNote}</p>{problem.decidedAt ? <p className={hint}>{formatAdminTimestamp(problem.decidedAt)}</p> : null}</div> : null}
    {problem.status !== "OPEN" || !canDecide ? null : deciding
      ? <Decide problem={problem} number={number} onCancel={() => setDeciding(false)} onDecided={onDecided} onStale={onStale} />
      : <button type="button" className={primary} onClick={() => setDeciding(true)}>Decide</button>}
  </article>;
}

function Decide({ problem, number, onCancel, onDecided, onStale }: {
  problem: OrderProblem; number: string; onCancel: () => void; onDecided: (text: string) => void; onStale: (text: string) => void;
}) {
  const [form, setForm] = useState<DecisionForm>({ outcome: "", refund: "", note: "" });
  const [asked, setAsked] = useState<Decision | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const check = () => {
    const checked = decisionBody(form, problem);
    setError(checked.ok ? "" : checked.error);
    if (checked.ok) setAsked(checked.body);
  };
  const send = async (decision: Decision) => {
    setBusy(true); setError("");
    try {
      await staffCall(`trust/admin/disputes/${problem.id}/decide`, orderProblemSchema, "POST", decision);
      onDecided(`Order ${number}: ${decision.outcome === "REJECTED" ? "rejected" : decision.refundPaise ? `accepted, refund of ${formatPaise(decision.refundPaise)} recorded. The payments team must now send the money` : "accepted without a refund"}.`);
    } catch (failure) {
      const code = failure instanceof StaffCallError ? failure.code : "";
      const text = code === "VERSION_MISMATCH" ? `Order ${number} changed since you opened it, for example the chef answered. The newest details are shown now: read them, then decide again.` : errorText(failure);
      setAsked(null); setError(text); setBusy(false);
      if (code === "VERSION_MISMATCH" || code === "DISPUTE_DECIDED") onStale(text);
    }
  };

  if (asked) return <div role="alertdialog" aria-label="Confirm the decision" className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4">
    <p className="text-sm font-semibold">{asked.outcome === "REJECTED" ? `Reject the problem with order ${number}? The customer gets nothing back.`
      : asked.refundPaise ? `Accept with a refund of ${formatPaise(asked.refundPaise)} for order ${number}? This only records the refund. Craves does not send the money by itself: the payments team must send it.`
      : `Accept the problem with order ${number} without a refund?`} The customer and the chef will see your note, and the decision can&apos;t be changed.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={danger} disabled={busy} onClick={() => void send(asked)}>{busy ? "Sending..." : asked.outcome === "REJECTED" ? "Reject" : asked.refundPaise ? `Record refund of ${formatPaise(asked.refundPaise)}` : "Accept without a refund"}</button>
      <button type="button" className={button} autoFocus disabled={busy} onClick={() => setAsked(null)}>Go back</button></div>
  </div>;

  return <form className="space-y-3 rounded-xl border border-zinc-200 p-4" onSubmit={event => { event.preventDefault(); check(); }}>
    <div className="flex flex-wrap gap-4" role="radiogroup" aria-label="Decision">
      <Choice name={`decision-${problem.id}`} checked={form.outcome === "RESOLVED"} onChange={() => setForm({ ...form, outcome: "RESOLVED" })}>Accept</Choice>
      <Choice name={`decision-${problem.id}`} checked={form.outcome === "REJECTED"} onChange={() => setForm({ ...form, outcome: "REJECTED" })}>Reject</Choice>
    </div>
    {form.outcome !== "RESOLVED" ? null : problem.refundablePaise > 0
      ? <label className={`${label} max-w-xs`}>Refund ₹ (optional)<input className={input} inputMode="decimal" value={form.refund} onChange={event => setForm({ ...form, refund: event.target.value })} />
          <span className={hint}>At most {formatPaise(problem.refundablePaise)}. Empty: no refund.</span></label>
      : <p className="text-sm text-zinc-600">Nothing can be refunded here: this order was already refunded in full, or that refund is on its way.</p>}
    <label className={label}>Note<textarea className={input} rows={3} maxLength={500} value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} />
      <span className={hint}>The customer and the chef both see this note.</span></label>
    {error ? <p role="alert" className="text-sm font-semibold text-red-700">{error}</p> : null}
    <div className="flex flex-wrap gap-2"><button type="submit" className={primary}>Continue</button>
      <button type="button" className={button} onClick={onCancel}>Cancel</button></div>
  </form>;
}
