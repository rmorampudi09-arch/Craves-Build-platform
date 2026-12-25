"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { emailError, signInWithEmail } from "@/features/sign-in/lib/email-sign-in";
import { hasDeskAccess } from "../lib/desk-data";
import { EntryPage, field, muted, primary, problem } from "./desk-shell";

const label = "text-[15px] font-semibold";

export function DeskSignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (emailError(email) || password.length < 8) return setError("Enter your email address and your password.");
    setBusy(true); setError("");
    try {
      const identity = await signInWithEmail(email, password);
      if (!hasDeskAccess(identity.roles)) {
        // A Craves account without desk access must not stay signed in on this page.
        await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
        throw new Error("This account does not have FSSAI desk access. Ask your Craves contact to give access.");
      }
      router.replace("/fssai/desk");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-in could not be completed.");
      setBusy(false);
    }
  }

  return <EntryPage>
    <form onSubmit={submit} className="flex flex-col gap-[22px]" noValidate>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[28px] font-bold tracking-tight">Sign in</h1>
        <p className={`text-[15px] leading-snug ${muted}`}>For Craves FSSAI agents. Use the email address Craves gave access to.</p>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="desk-email" className={label}>Email address</label>
        <input id="desk-email" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className={field} />
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor="desk-password" className={label}>Password</label>
          <Link href="/fssai/reset" className="text-[15px] underline">Forgot password?</Link>
        </div>
        <div className="flex gap-2">
          <input id="desk-password" type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
          <button type="button" onClick={() => setShow(!show)} aria-pressed={show} className="h-[50px] min-w-[72px] rounded-xl border border-white/15 bg-white/[0.08] px-3.5 text-[15px] font-semibold">{show ? "Hide" : "Show"}</button>
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl border border-[#f62e18] bg-[#f62e18]/15 px-4 py-3 text-[15px]">{error}</p>}
      <button type="submit" disabled={busy} className={primary}>{busy ? "Signing in…" : "Sign in"}</button>
      <p className={`text-center text-sm leading-snug ${muted}`}>Only FSSAI agents added by Craves can sign in here. First time? Set your password with <Link href="/fssai/reset" className="underline">Forgot password</Link>.</p>
    </form>
  </EntryPage>;
}

export function DeskPasswordReset() {
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function post(path: string, body: unknown, fallback: string): Promise<Record<string, unknown> | null> {
    setBusy(true); setError("");
    const response = await fetch(`/api/fssai/password/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (response?.ok) return await response.json().catch(() => ({})) as Record<string, unknown>;
    setError(response ? await problem(response, fallback) : "We could not reach Craves. Check your connection and try again.");
    return null;
  }

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    if (emailError(email)) return setError("Enter a valid email address.");
    const sent = await post("start", { email: email.trim() }, "The code could not be sent right now. Try again shortly.");
    if (typeof sent?.challengeId === "string") { setChallengeId(sent.challengeId); setOtp(""); setStep("code"); }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (!/^[0-9]{6}$/.test(otp)) return setError("Enter the 6-digit code.");
    if (password.length < 8) return setError("Use at least 8 characters for the password.");
    if (password !== again) return setError("The two passwords do not match.");
    if (await post("finish", { challengeId, otp, password }, "The password could not be saved. Request a new code and try again.")) setStep("done");
  }

  return <EntryPage>
    {step === "email" && <form onSubmit={sendCode} className="flex flex-col gap-[22px]" noValidate>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[28px] font-bold tracking-tight">Reset password</h1>
        <p className={`text-[15px] leading-snug ${muted}`}>Enter your email address. We will send an OTP to your registered mobile number.</p>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="reset-email" className={label}>Email address</label>
        <input id="reset-email" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className={field} />
      </div>
      {error && <p role="alert" className="rounded-xl border border-[#f62e18] bg-[#f62e18]/15 px-4 py-3 text-[15px]">{error}</p>}
      <button type="submit" disabled={busy} className={primary}>{busy ? "Sending…" : "Send OTP"}</button>
      <Link href="/fssai" className="text-center text-[15px] underline">Back to sign in</Link>
    </form>}
    {step === "code" && <form onSubmit={savePassword} className="flex flex-col gap-[22px]" noValidate>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[28px] font-bold tracking-tight">Enter the OTP</h1>
        <p className={`text-[15px] leading-snug ${muted}`}>If this email has desk access, we sent a 6-digit code to its registered mobile number. The code works for 5 minutes.</p>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="reset-otp" className={label}>OTP</label>
        <input id="reset-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))} className={`${field} h-[58px] text-[26px] font-bold tracking-[0.4em]`} />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="reset-password" className={label}>New password</label>
        <input id="reset-password" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
        <span className={`text-sm ${muted}`}>Use at least 8 characters.</span>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="reset-again" className={label}>Type it again</label>
        <input id="reset-again" type="password" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} className={field} />
      </div>
      {error && <p role="alert" className="rounded-xl border border-[#f62e18] bg-[#f62e18]/15 px-4 py-3 text-[15px]">{error}</p>}
      <button type="submit" disabled={busy} className={primary}>{busy ? "Saving…" : "Save password"}</button>
      <div className="flex flex-wrap justify-between gap-3 text-[15px]">
        <Link href="/fssai" className="underline">Back to sign in</Link>
        <button type="button" disabled={busy} onClick={() => void sendCode()} className="underline">Send the code again</button>
      </div>
    </form>}
    {step === "done" && <div role="status" className="flex flex-col gap-[22px]">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[28px] font-bold tracking-tight">Password saved</h1>
        <p className={`text-[15px] leading-snug ${muted}`}>Sign in with your email address and the new password.</p>
      </div>
      <Link href="/fssai" className={primary}>Sign in</Link>
    </div>}
  </EntryPage>;
}
