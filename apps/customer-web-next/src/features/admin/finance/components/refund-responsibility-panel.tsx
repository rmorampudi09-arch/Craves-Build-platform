"use client";

import { useEffect, useRef, useState } from "react";
import { adminFetch } from "@/features/admin/shell/lib/admin-renewal";
import { formatAdminTimestamp } from "@/features/admin/shell/lib/admin-navigation";
import { rupees } from "@/features/admin/finance/lib/insights-contract";
import { refundDecisionSchema, refundRowSchema, refundRowsSchema, type RefundRow } from "@/features/admin/finance/lib/refund-responsibility-contract";

function Decide({ row, onDecided }: { row: RefundRow; onDecided: () => void }) {
  const [who, setWho] = useState<"CHEF" | "CRAVES" | "">("");
  const [amount, setAmount] = useState(row.maximumDeduction);
  const [reason, setReason] = useState("");
  const [state, setState] = useState({ busy: false, message: "" });
  // One request key until a field changes, so pressing Save again cannot record a second decision.
  const key = useRef<string | null>(null);
  const edit = (update: () => void) => { key.current = null; update(); };
  async function save() {
    key.current ??= crypto.randomUUID();
    const body = refundDecisionSchema.safeParse({ requestKey: key.current, responsibility: who, amount: who === "CHEF" ? Number(amount).toFixed(2) : null, reason });
    if (!body.success || (who === "CHEF" && Number(amount) > Number(row.maximumDeduction))) {
      setState({ busy: false, message: who === "" ? "Choose whose fault it was." : !reason.trim() ? "Write why, in the box. It is kept in the record."
        : `The amount must be more than ₹0 and at most ${rupees(row.maximumDeduction)}, what the chef earned on this order.` });
      return;
    }
    setState({ busy: true, message: "" });
    try {
      const response = await adminFetch(`/api/admin/finance/refund-responsibility/${row.refundId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body.data) });
      if (!response.ok) throw new Error(response.status === 403 ? "Your account can't decide refunds." : response.status === 409 ? "This refund was already decided, or the amount no longer fits. Refresh the list."
        : "The decision wasn't saved. Saving again with the same details is safe: it can't be recorded twice.");
      refundRowSchema.parse(await response.json());
      onDecided();
    } catch (error) { setState({ busy: false, message: error instanceof Error ? error.message : "The decision wasn't saved. Try again." }); }
  }
  return <div className="fn-form" style={{ marginTop: 12 }}>
    <fieldset disabled={state.busy} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 8 }}><legend className="fn-small">Whose fault was it? This cannot be changed afterwards.</legend>
      <label><input type="radio" name={`who-${row.refundId}`} checked={who === "CHEF"} onChange={() => edit(() => setWho("CHEF"))} /> The chef’s fault: take it from the chef’s balance</label>
      <label><input type="radio" name={`who-${row.refundId}`} checked={who === "CRAVES"} onChange={() => edit(() => setWho("CRAVES"))} /> Not the chef’s fault: Craves bears it, the chef loses nothing</label></fieldset>
    {who === "CHEF" && <label className="fn-field">Amount to take from the chef (at most {rupees(row.maximumDeduction)})
      <input inputMode="decimal" value={amount} disabled={state.busy} maxLength={16} onChange={event => edit(() => setAmount(event.target.value.replace(/[^0-9.]/g, "")))} /></label>}
    <label className="fn-field">Why (kept in the record)<textarea maxLength={1000} value={reason} disabled={state.busy} onChange={event => edit(() => setReason(event.target.value))} /></label>
    <div className="cr-actions"><button type="button" className="cr-button cr-primary" disabled={state.busy} onClick={() => void save()}>{state.busy ? "Saving…" : "Save the decision"}</button></div>
    {state.message && <p className="fn-small" role="status" style={{ color: "var(--fn-ink)" }}>{state.message}</p>}
  </div>;
}

/**
 * Refunds of delivered orders. Until an admin decides one, that chef cannot be paid. The chef's fault takes the amount
 * from the chef's balance (it can go below zero and is recovered from later earnings); otherwise Craves bears it.
 */
export function RefundResponsibilityPanel({ names, onChanged }: { names: (chefId: string | null) => string; onChanged: () => void }) {
  const [rows, setRows] = useState<RefundRow[] | null>(null);
  const [error, setError] = useState("");
  async function load() {
    try {
      const response = await adminFetch("/api/admin/finance/refund-responsibility", { cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 403 ? "Your account can't see refund decisions." : "Refunds to decide couldn't be loaded.");
      setRows(refundRowsSchema.parse(await response.json())); setError("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Refunds to decide couldn't be loaded."); }
  }
  useEffect(() => { void load(); }, []);
  if (!rows) return error ? <div className="fn-alert" role="alert"><span>{error}</span><button type="button" className="cr-button" onClick={() => void load()}>Try again</button></div> : null;
  const open = rows.filter(row => row.responsibility === null);
  const decided = rows.filter(row => row.responsibility !== null);
  if (rows.length === 0) return null;
  const facts = (row: RefundRow) => <><strong>{names(row.chefIdentityId)}</strong>
    <small> · refunded {rupees(row.refundAmount)}{row.refundedAt ? ` on ${formatAdminTimestamp(row.refundedAt)}` : ""} · chef earned {rupees(row.chefEarning)} on the order · {row.refundReference}</small></>;
  return <section className="fn-card fn-list">
    <header><div><h2>Refunds to decide</h2><p className="fn-small">{open.length === 0 ? "Every refund has a decision." : `${open.length} ${open.length === 1 ? "refund is" : "refunds are"} waiting. The chef can't be paid until it is decided.`}</p></div></header>
    {error && <p className="fn-small" role="alert">{error}</p>}
    {open.map(row => <details key={row.refundId} className="fn-details"><summary>{facts(row)}</summary><Decide row={row} onDecided={() => { void load(); onChanged(); }} /></details>)}
    {decided.length > 0 && <details className="fn-details"><summary>Decided ({decided.length})</summary><ul className="fn-small" style={{ display: "grid", gap: 8, paddingLeft: 18 }}>
      {decided.map(row => <li key={row.refundId}>{facts(row)}<br />{row.responsibility === "CHEF"
        ? `Chef’s fault: ${rupees(row.deducted ?? "0.00")} taken from the chef, ${row.recovered ? "already taken from a payout" : "still to be taken from the next payout"}.` : "Craves bears it."}
        {row.reason ? ` ${row.reason}` : ""}{row.decidedAt ? ` (${formatAdminTimestamp(row.decidedAt)})` : ""}</li>)}</ul></details>}
  </section>;
}
