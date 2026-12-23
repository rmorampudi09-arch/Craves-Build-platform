"use client";

import { useCallback, useEffect, useState } from "react";
import { errorText, staffCall, StaffCallError } from "@/features/admin/advanced/lib/advanced-admin";
import type { Rule } from "@/features/admin/advanced/lib/rules";
import { button, hint, input, label, primary, Section } from "@/features/admin/shell/components/admin-form";

/** Shows and saves one rule. A rule that was never saved starts empty: the suggested values are help text, not saved values. */
export function RuleForm({ rule, canChange }: { rule: Rule; canChange: boolean }) {
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [closed, setClosed] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setForm(await staffCall(rule.readPath, rule.schema)); setClosed(false); }
    catch (failure) {
      if (failure instanceof StaffCallError && failure.code === rule.notSetCode) { setForm({}); setClosed(true); }
      else setError(errorText(failure));
    }
  }, [rule]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    const checked = form ? rule.toBody(form) : null;
    if (!checked) return;
    setMessage(""); setError("");
    if (!checked.ok) { setError(checked.error); return; }
    setBusy(true);
    try { setForm(await staffCall(rule.savePath, rule.schema, "PUT", checked.body)); setClosed(false); setMessage("Saved. This applies from now on."); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  };

  return <form onSubmit={event => { event.preventDefault(); void save(); }}><Section title={rule.title}>
    {closed ? <p className="text-sm font-semibold text-amber-800">{rule.closedText}</p> : null}
    {form ? <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{rule.fields.map(field =>
        <label key={field.key} className={label}>{field.label}
          <input className={input} inputMode="numeric" disabled={!canChange} value={form[field.key] ?? ""} onChange={event => setForm({ ...form, [field.key]: event.target.value })} />
          <span className={hint}>{field.hint}</span></label>)}</div>
      {canChange ? <button type="submit" className={primary} disabled={busy}>{busy ? "Saving..." : "Save"}</button> : null}
    </> : error ? <button type="button" className={button} onClick={() => { setError(""); void load(); }}>Try again</button> : <p role="status">Loading...</p>}
    {error ? <p role="alert" className="text-sm font-semibold text-red-700">{error}</p> : null}
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}
  </Section></form>;
}
