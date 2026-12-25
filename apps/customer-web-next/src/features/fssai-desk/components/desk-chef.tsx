"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { readPhoto } from "@/shared/lib/ocr-contract";
import { chefName, deskChefDetailsSchema, indiaDate, isCompleted, statusWords, type DeskChefDetails } from "../lib/desk-data";
import { card, DeskPage, field, light, muted, primary, problem, quiet } from "./desk-shell";

const PROOF: Record<string, string> = { AADHAAR: "Aadhaar card", PAN: "PAN card", BANK_STATEMENT: "Bank statement", OTHER_GOVERNMENT_ID: "Other government ID" };
const LANGUAGE: Record<string, string> = { en: "English", te: "Telugu", hi: "Hindi", kn: "Kannada" };
const DOCUMENT: Record<string, string> = {
  APPLICANT_PHOTO: "Chef photo", KITCHEN_PHOTO_1: "Kitchen photo 1", KITCHEN_PHOTO_2: "Kitchen photo 2", FSSAI_LICENSE: "FSSAI certificate",
  GOVERNMENT_ID_FRONT: "ID proof, front", GOVERNMENT_ID_BACK: "ID proof, back", SELECTED_PROOF_FRONT: "ID proof, front", SELECTED_PROOF_BACK: "ID proof, back",
  TAX_ID_CARD: "PAN card", PAN_CARD: "PAN card", AADHAAR_CARD: "Aadhaar card",
};
type Row = [label: string, value: string | number | boolean | null | undefined];

function Section({ title, rows }: { title: string; rows: Row[] }) {
  return <section className={`${card} flex flex-col gap-2`}>
    <h2 className="mb-1 text-[22px] font-bold tracking-tight">{title}</h2>
    <dl>{rows.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-5 gap-y-1 border-t border-white/15 py-3">
      <dt className={`text-[15px] ${muted}`}>{label}</dt>
      <dd className="max-w-[340px] text-right text-base font-semibold [overflow-wrap:anywhere]">{value === null || value === undefined || value === "" ? <span className={`font-normal ${muted}`}>Not given</span> : String(value)}</dd>
    </div>)}</dl>
  </section>;
}

/** Everything one chef gave Craves, their files, and the certificate upload that ends with "Mark completed". */
export function DeskChef({ identityId }: { identityId: string }) {
  const [found, setFound] = useState<DeskChefDetails | null>(null);
  const [message, setMessage] = useState("Loading this chef…");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  const [read, setRead] = useState<{ name?: string; businessName?: string; address?: string; validUntil?: string } | null>(null);
  const [number, setNumber] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const base = `/api/fssai/chefs/${identityId}`;

  const show = useCallback((value: unknown) => {
    const parsed = deskChefDetailsSchema.safeParse(value);
    if (!parsed.success) return false;
    setFound(parsed.data); setMessage("");
    setNumber((current) => current || parsed.data.chef.fssaiNumber || "");
    return true;
  }, []);

  useEffect(() => {
    void (async () => {
      const response = await fetch(base, { cache: "no-store" });
      if (response.status === 401 || response.status === 403) return router.replace("/fssai");
      if (response.status === 404) return setMessage("This chef was not found.");
      if (!response.ok || !show(await response.json().catch(() => null))) setMessage("This chef's details are not available right now. Reload the page in a minute.");
    })().catch(() => setMessage("We could not reach Craves. Check your connection and reload the page."));
  }, [base, show, router]);

  async function send(path: string, init: RequestInit, working: string, fallback: string): Promise<boolean> {
    setBusy(working); setError("");
    const response = await fetch(`${base}/${path}`, { method: "POST", ...init }).catch(() => null);
    setBusy("");
    if (response?.ok && show(await response.json().catch(() => null))) return true;
    setError(response ? await problem(response, fallback) : "We could not reach Craves. Check your connection and try again.");
    return false;
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type) || file.size > 9 * 1024 * 1024) return setError("Use a PDF, JPG or PNG file of up to 9 MB.");
    const form = new FormData();
    form.set("file", file);
    setNote(""); setRead(null);
    if (!await send("certificate", { body: form }, "Uploading the certificate…", "The certificate could not be uploaded. Try again.")) return;
    if (file.type === "application/pdf") return setNote("The certificate is saved. Craves reads photos (JPG or PNG), not PDF files: type the 14-digit FSSAI number from the certificate below.");
    setBusy("Reading the certificate…");
    try {
      const fields = (await readPhoto("CHEF_DOCUMENT", file)).fields;
      setRead({ name: fields.name, businessName: fields.businessName, address: fields.address, validUntil: fields.validUntil });
      const readNumber = fields.fssaiNumber ?? "";
      if (/^[0-9]{14}$/.test(readNumber)) setNumber(readNumber);
      setNote(readNumber ? "Read from the certificate. Compare each detail with the certificate and correct the number if it is wrong." : "The certificate is saved, but the FSSAI number could not be read from it. Type the 14-digit number below.");
    } catch (failure) {
      setNote(`The certificate is saved. ${failure instanceof Error ? failure.message : "It could not be read right now."} Type the 14-digit FSSAI number below.`);
    } finally {
      setBusy("");
    }
  }

  async function complete(event: FormEvent) {
    event.preventDefault();
    if (!/^[0-9]{14}$/.test(number)) return setError("Enter the 14-digit FSSAI number from the certificate.");
    if (await send("complete", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fssaiNumber: number }) }, "Marking completed…", "This chef could not be marked completed. Try again.")) setNote("");
  }

  if (!found) return <DeskPage>
    <Link href="/fssai/desk" className="self-start text-[15px] font-semibold underline">All chefs</Link>
    <p role="status" className={card}>{message}</p>
  </DeskPage>;

  const { chef, documents } = found;
  const d = found.details ?? {};
  const value = (key: string) => d[key] ?? null;
  const done = isCompleted(chef);
  const certificate = documents.find((document) => document.type === "FSSAI_LICENSE");
  const personal: Row[] = [["First name", value("firstName") ?? chef.firstName], ["Last name", value("lastName") ?? chef.lastName], ["Date of birth", value("dateOfBirth")],
    ["Phone", chef.phoneNumber], ["Email", value("email") ?? chef.email], ["Preferred language", LANGUAGE[String(value("language"))] ?? value("language")]];
  const kitchen: Row[] = [["Kitchen name", value("kitchenName") ?? chef.kitchenName], ["About the kitchen", value("kitchenDescription")], ["Address line 1", value("addressLine1")],
    ["Address line 2", value("addressLine2")], ["Landmark", value("landmark")], ["City", value("city") ?? chef.city], ["State", value("state")], ["PIN code", value("postalCode")],
    ["Map location", value("latitude") !== null && value("longitude") !== null ? `${value("latitude")}, ${value("longitude")}` : null]];
  const proof: Row[] = [["ID proof type", PROOF[String(value("proofKind"))] ?? value("proofKind")], ["Other government ID", value("otherGovernmentId")], ["FSSAI number", chef.fssaiNumber]];
  const application: Row[] = [["Status", statusWords(chef)], ["Started", indiaDate(chef.startedAt)], ["Last active", indiaDate(chef.lastActivityAt)], ["Completed", done ? indiaDate(chef.completedAt) : null]];

  async function copyAll() {
    const text = ([["Personal details", personal], ["Kitchen details", kitchen], ["ID proof and FSSAI", proof], ["Application", application]] as [string, Row[]][])
      .map(([title, rows]) => `${title}\n${rows.map(([label, entry]) => `${label}: ${entry ?? ""}`).join("\n")}`).join("\n\n");
    await navigator.clipboard.writeText(text).then(() => setCopied(true), () => setError("Copying is blocked in this browser. Select the details and copy them."));
  }

  return <DeskPage>
    <Link href="/fssai/desk" className="self-start text-[15px] font-semibold underline">All chefs</Link>
    <div className="flex flex-wrap items-end justify-between gap-5">
      <div className="flex flex-col gap-2.5">
        <h1 className="text-[34px] font-bold leading-tight tracking-tight sm:text-[44px]">{chefName(chef)}</h1>
        <div className={`flex flex-wrap items-center gap-x-3.5 gap-y-2.5 text-base ${muted}`}>
          <span>{[chef.kitchenName, chef.city].filter(Boolean).join(", ") || "Kitchen not entered yet"}</span>
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-2 text-sm font-semibold text-white">
            <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: done ? "#ffffff" : "#f62e18" }} />{done ? "Completed" : statusWords(chef)}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button type="button" onClick={() => void copyAll()} className={`${quiet} min-h-[48px] px-5 text-base`}>{copied ? "Copied" : "Copy all details"}</button>
        {/* One zip that opens as a folder named after the chef, with every file named after the chef too. */}
        <a href={`${base}/folder`} download className={`${light} min-h-[48px] px-5 text-base`}>Download all files</a>
      </div>
    </div>

    <section aria-label="FSSAI certificate" className={`${card} flex flex-col gap-5`}>
      {done ? <div role="status" className="flex flex-col gap-2">
        <h2 className="text-[22px] font-bold tracking-tight">Registration completed</h2>
        <p className={`text-base leading-normal ${muted}`}>{chefName(chef)} can add menu items and start selling. FSSAI number {chef.fssaiNumber}. Craves has told the chef: &ldquo;Your kitchen is ready to go live&rdquo;.</p>
      </div> : found.blockedBy ? <div className="flex flex-col gap-2">
        <h2 className="text-[22px] font-bold tracking-tight">Registration not finished</h2>
        <p className={`text-base leading-normal ${muted}`}>{found.blockedBy} You can still use the details and files below to apply for the licence.</p>
      </div> : <form onSubmit={complete} className="flex flex-col gap-5" noValidate>
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-5">
          <div className="flex flex-[1_1_420px] flex-col gap-2">
            <h2 className="text-[22px] font-bold tracking-tight">FSSAI certificate</h2>
            <p className={`text-base leading-normal ${muted}`}>{certificate ? `Certificate on file: ${certificate.fileName}.` : chef.fssaiNumber ? "This chef gave an FSSAI number but no certificate." : "This chef has not given an FSSAI number. Use the details on this page to apply for the licence."} Upload the certificate when it is issued; Craves reads the number from a JPG or PNG.</p>
          </div>
          <div className="flex flex-col items-start gap-2">
            <input ref={picker} type="file" accept="application/pdf,image/jpeg,image/png" onChange={(event) => void upload(event)} className="sr-only" aria-label="Certificate file" tabIndex={-1} />
            <button type="button" disabled={busy !== ""} onClick={() => picker.current?.click()} className={certificate ? `${quiet} min-h-[54px] px-6 text-base` : primary}>{certificate ? "Upload a different file" : "Upload certificate"}</button>
            <span className={`text-[13px] ${muted}`}>PDF, JPG or PNG, up to 9 MB</span>
          </div>
        </div>
        {read && <dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">{([["Name on certificate", read.name], ["Kitchen or business name", read.businessName], ["Area and address", read.address], ["Valid until", read.validUntil]] as Row[])
          .map(([label, entry]) => <div key={label} className="rounded-xl bg-white/[0.06] px-4 py-3"><dt className={`text-sm ${muted}`}>{label}</dt><dd className="text-base font-semibold [overflow-wrap:anywhere]">{entry || "Not read"}</dd></div>)}</dl>}
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex min-w-[240px] flex-[0_1_320px] flex-col gap-2">
            <label htmlFor="desk-fssai" className="text-[15px] font-semibold">FSSAI number (14 digits)</label>
            <input id="desk-fssai" inputMode="numeric" maxLength={14} value={number} onChange={(event) => setNumber(event.target.value.replace(/\D/g, ""))} className={`${field} tabular-nums`} />
          </div>
          <button type="submit" disabled={busy !== ""} className={primary}>Mark completed</button>
        </div>
        <p className={`text-sm leading-normal ${muted}`}>Mark completed finishes this chef&rsquo;s registration: the uploaded files and the application are approved, the chef can add menu items and start selling, and Craves tells them &ldquo;Your kitchen is ready to go live&rdquo;.</p>
      </form>}
      {busy && <p role="status" className="text-[15px] font-semibold">{busy}</p>}
      {note && <p role="status" className="rounded-xl bg-white/[0.08] px-4 py-3 text-[15px]">{note}</p>}
      {error && <p role="alert" className="rounded-xl border border-[#f62e18] bg-[#f62e18]/15 px-4 py-3 text-[15px]">{error}</p>}
    </section>

    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-6"><Section title="Personal details" rows={personal} /><Section title="ID proof and FSSAI" rows={proof} /></div>
      <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-6"><Section title="Kitchen details" rows={kitchen} /><Section title="Application" rows={application} /></div>
    </div>

    <section className={`${card} flex flex-col gap-5`}>
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[22px] font-bold tracking-tight">Photos and documents</h2>
        <p className={`text-[15px] ${muted}`}>Each file downloads with the chef&rsquo;s name in the file name, so files from different chefs never get mixed up.</p>
      </div>
      {documents.length === 0 ? <p className="rounded-[14px] bg-white/[0.08] p-5 text-base">This chef has not uploaded any photo or document yet.</p>
        : <div className="flex flex-wrap gap-5">{documents.map((document) => <div key={document.id} className="flex min-w-0 max-w-[270px] flex-[1_1_230px] flex-col gap-3">
          <div className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-2xl border border-white/15 bg-white/[0.08]">
            {document.contentType?.startsWith("image/")
              ? <img src={`${base}/documents/${document.id}`} alt={`${DOCUMENT[document.type] ?? document.type} of ${chefName(chef)}`} loading="lazy" className="h-full w-full object-cover" />
              : <span className={`text-sm ${muted}`}>PDF file</span>}
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-base font-semibold">{DOCUMENT[document.type] ?? document.type}</span>
            <span className={`text-[13px] [overflow-wrap:anywhere] ${muted}`}>{document.fileName}</span>
          </div>
          <a href={`${base}/documents/${document.id}`} download={document.fileName} aria-label={`Download ${DOCUMENT[document.type] ?? document.type}`} className={light}>Download</a>
        </div>)}</div>}
    </section>
  </DeskPage>;
}
