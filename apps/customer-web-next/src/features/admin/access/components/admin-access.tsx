"use client";

import { useEffect, useState, type FormEvent } from "react";
import { adminFetch } from "@/features/admin/shell/lib/admin-renewal";

type Person = { identityId: string; name: string | null; email: string | null; phone: string; roles: string[] };
type Pending = { challengeId: string; sentTo: string | null; summary: string };
const words = (role: string) => role === "FSSAI_ADMIN" ? "FSSAI admin" : role.charAt(0) + role.slice(1).toLowerCase().replace(/_/g, " ");
const input = "h-[50px] w-full rounded-xl border border-[#e5e7eb] bg-white px-4 text-[17px] text-[#1a1a1a] placeholder:text-[#6b6b6b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f62e18]";
const panel = "rounded-3xl border border-[#e5e7eb] bg-white p-6 text-[#1a1a1a] sm:p-7";
const red = "min-h-[54px] rounded-[14px] bg-[#f62e18] px-6 text-[19px] font-bold text-white disabled:opacity-60";
const plain = "min-h-[44px] rounded-xl border border-[#e5e7eb] bg-white px-4 text-[15px] font-semibold text-[#1a1a1a]";

function parse(value: unknown): { people: Person[]; roles: string[] } | null {
  const body = value as { people?: unknown; roles?: unknown } | null;
  if (!Array.isArray(body?.people) || !Array.isArray(body.roles)) return null;
  return { people: body.people as Person[], roles: (body.roles as unknown[]).filter((role): role is string => typeof role === "string") };
}

/**
 * Who can use the FSSAI desk and the admin centre. Giving or removing access takes effect only after the
 * administrator enters the OTP sent to their own mobile, as with a net-banking payment.
 */
export function AdminAccess() {
  const [people, setPeople] = useState<Person[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [message, setMessage] = useState("Loading people with access…");
  const [form, setForm] = useState({ fullName: "", email: "", phoneNumber: "" });
  const [chosen, setChosen] = useState<string[]>(["FSSAI_ADMIN"]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    void (async () => {
      const response = await adminFetch("/api/admin/access/people", { cache: "no-store" });
      const loaded = response.ok ? parse(await response.json().catch(() => null)) : null;
      if (!loaded) return setMessage(response.status === 403 ? "Only a platform administrator can open this page." : response.status === 404 ? "Admin access is not switched on yet." : "People with access are not available right now.");
      setPeople(loaded.people); setRoles(loaded.roles); setMessage("");
    })().catch(() => setMessage("People with access are not available right now."));
  }, []);

  async function post(action: string, body: unknown): Promise<Record<string, unknown> | null> {
    setBusy(true); setError(""); setDone("");
    const response = await adminFetch(`/api/admin/access/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const result = await response?.json().catch(() => null) as Record<string, unknown> | null;
    setBusy(false);
    if (response?.ok && result) return result;
    setError(typeof result?.message === "string" ? result.message : "That could not be done right now. Try again.");
    return null;
  }

  async function start(action: "grant" | "remove", body: unknown, summary: string) {
    const sent = await post(action, body);
    if (typeof sent?.challengeId === "string") { setPending({ challengeId: sent.challengeId, sentTo: typeof sent.sentTo === "string" ? sent.sentTo : null, summary }); setOtp(""); }
  }

  function grant(event: FormEvent) {
    event.preventDefault();
    const digits = form.phoneNumber.replace(/\D/g, "").slice(-10);
    if (form.fullName.trim().length < 2 || !/^\S+@\S+\.\S+$/.test(form.email.trim()) || !/^[6-9][0-9]{9}$/.test(digits) || chosen.length === 0) {
      return setError("Enter the name, email and 10-digit mobile number, and choose at least one role.");
    }
    void start("grant", { fullName: form.fullName.trim(), email: form.email.trim(), phoneNumber: digits, roles: chosen }, `give ${form.fullName.trim()} access as ${chosen.map(words).join(", ")}`);
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!pending) return;
    if (!/^[0-9]{6}$/.test(otp)) return setError("Enter the 6-digit code.");
    const loaded = parse(await post("confirm", { challengeId: pending.challengeId, otp }));
    if (!loaded) return;
    setPeople(loaded.people); setDone(`Done: ${pending.summary}.`); setPending(null);
    setForm({ fullName: "", email: "", phoneNumber: "" }); setChosen(["FSSAI_ADMIN"]);
  }

  if (message) return <p role="status" className={panel}>{message}</p>;
  return <div className="flex flex-wrap items-start gap-6">
    <section aria-label="Give access" className={`${panel} min-w-0 flex-[1_1_420px]`}>
      {pending ? <form onSubmit={confirm} className="flex flex-col gap-5" noValidate>
        <h2 className="text-[22px] font-bold tracking-tight">Confirm with OTP</h2>
        <p className="text-base leading-normal text-[#6b6b6b]">We sent a 6-digit code to your mobile{pending.sentTo ? ` (${pending.sentTo})` : ""}. Enter it to <strong className="text-[#1a1a1a]">{pending.summary}</strong>. Nothing changes until you confirm. The code works for 5 minutes.</p>
        <div className="flex flex-col gap-2">
          <label htmlFor="access-otp" className="text-[15px] font-semibold">OTP</label>
          <input id="access-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))} className={`${input} h-[58px] text-[26px] font-bold tracking-[0.4em]`} />
        </div>
        {error && <p role="alert" className="rounded-xl border border-[#f62e18] px-4 py-3 text-[15px]">{error}</p>}
        <button type="submit" disabled={busy} className={red}>{busy ? "Confirming…" : "Confirm"}</button>
        <button type="button" disabled={busy} onClick={() => { setPending(null); setError(""); }} className={plain}>Back</button>
      </form> : <form onSubmit={grant} className="flex flex-col gap-5" noValidate>
        <h2 className="text-[22px] font-bold tracking-tight">Give access</h2>
        {([["fullName", "Full name", "text", "name"], ["email", "Email address", "email", "email"], ["phoneNumber", "Mobile number", "tel", "tel"]] as const).map(([key, label, type, complete]) =>
          <div key={key} className="flex flex-col gap-2">
            <label htmlFor={`access-${key}`} className="text-[15px] font-semibold">{label}</label>
            <input id={`access-${key}`} type={type} autoComplete={complete} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} className={input} />
          </div>)}
        <fieldset className="flex flex-col gap-2.5">
          <legend className="pb-2.5 text-[15px] font-semibold">Roles</legend>
          <div className="flex flex-wrap gap-2.5">{roles.map((role) => {
            const on = chosen.includes(role);
            return <button key={role} type="button" aria-pressed={on} onClick={() => setChosen(on ? chosen.filter((other) => other !== role) : [...chosen, role])}
              className={`min-h-[44px] rounded-full border px-4 text-[15px] font-semibold ${on ? "border-[#1a1a1a] bg-[#1a1a1a] text-white" : "border-[#e5e7eb] bg-white text-[#1a1a1a]"}`}>{words(role)}</button>;
          })}</div>
        </fieldset>
        {error && <p role="alert" className="rounded-xl border border-[#f62e18] px-4 py-3 text-[15px]">{error}</p>}
        {done && <p role="status" className="rounded-xl border border-[#e5e7eb] px-4 py-3 text-[15px] font-semibold">{done}</p>}
        <button type="submit" disabled={busy} className={red}>{busy ? "Sending the code…" : "Continue"}</button>
        <p className="text-sm leading-normal text-[#6b6b6b]">Any email address works. An FSSAI admin signs in at craves.in/fssai and sets their own password there with &ldquo;Forgot password&rdquo;, using the OTP sent to this mobile number. FSSAI admins cannot open the admin centre.</p>
      </form>}
    </section>
    <section className={`${panel} flex min-w-0 flex-[1.5_1_520px] flex-col gap-4`}>
      <h2 className="text-[22px] font-bold tracking-tight">People with access</h2>
      <div className="overflow-x-auto rounded-[14px] border border-[#e5e7eb]">
        <table className="w-full min-w-[540px] border-separate border-spacing-0 text-left text-[15px]">
          <thead><tr>{["Person", "Mobile", "Roles", "Access"].map((heading) => <th key={heading} scope="col" className="border-b border-[#e5e7eb] bg-[#f1f3f5] px-4 py-3 text-[13px] font-semibold text-[#6b6b6b]">{heading}</th>)}</tr></thead>
          <tbody>{people.map((person) => <tr key={person.identityId} className="[&:last-child>*]:border-b-0">
            <th scope="row" className="border-b border-[#e5e7eb] px-4 py-3 font-normal"><div className="font-semibold">{person.name || "Name not saved"}</div><div className="text-sm text-[#6b6b6b] [overflow-wrap:anywhere]">{person.email ?? "No email"}</div></th>
            <td className="whitespace-nowrap border-b border-[#e5e7eb] px-4 py-3 tabular-nums">{person.phone}</td>
            <td className="border-b border-[#e5e7eb] px-4 py-3">{person.roles.map(words).join(", ")}</td>
            <td className="border-b border-[#e5e7eb] px-4 py-2"><button type="button" disabled={busy || pending !== null} aria-label={`Remove access of ${person.name || person.phone}`}
              onClick={() => void start("remove", { identityId: person.identityId }, `remove all access of ${person.name || person.phone}`)} className={`${plain} disabled:opacity-50`}>Remove</button></td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="text-sm leading-normal text-[#6b6b6b]">Removing access asks for your OTP too and signs the person out. Mobile numbers are partly hidden.</p>
    </section>
  </div>;
}
