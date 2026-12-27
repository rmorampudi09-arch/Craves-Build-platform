"use client";

import { adminFetch } from "@/features/admin/shell/lib/admin-renewal";
import { CORRECTION_SECTIONS, parseOnboardingState, PROOF_OPTIONS, type OnboardingState } from "@/features/chef-onboarding/lib/chef-onboarding-v2-contract";
import { CHEF_SECTION_LABELS } from "@/features/chef-onboarding/lib/chef-onboarding-flow";

import { CheckCircle2, CircleAlert, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { AdminChefApplication } from "@/features/admin/chef-review/lib/admin-chef-review-contract";
import { parseAdminChefDocuments, type AdminChefDocument } from "@/features/admin/chef-review/lib/admin-chef-document-contract";

const LEGACY_REQUIREMENTS = [
  ["APPLICANT_PHOTO", "Applicant photograph"],
  ["GOVERNMENT_ID_FRONT", "Government photo ID — front"],
  ["GOVERNMENT_ID_BACK", "Government photo ID — back"],
  ["TAX_ID_CARD", "PAN / tax ID card"],
] as const;

function bytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function statusStyle(status: AdminChefDocument["status"]): string {
  if (status === "APPROVED") return "border-emerald-200 bg-emerald-50/60 text-emerald-900";
  if (status === "REJECTED") return "border-red-200 bg-red-50/70 text-red-900";
  return "border-amber-200 bg-amber-50/70 text-amber-900";
}

export function AdminChefReviewDetails({ applicationId, onboardingV2Enabled = false }: { applicationId: string; onboardingV2Enabled?: boolean }) {
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null);
  const [item, setItem] = useState<AdminChefApplication | null>(null);
  const [documents, setDocuments] = useState<AdminChefDocument[]>([]);
  const [documentsAvailable, setDocumentsAvailable] = useState(false);
  const [applicationReason, setApplicationReason] = useState("");
  const [correctionSections, setCorrectionSections] = useState<string[]>([]);
  // Kept apart from the whole-application rejection reason so evidence never pre-fills a rejection.
  const [reviewNote, setReviewNote] = useState("");
  const [documentReasons, setDocumentReasons] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("Loading chef application…");
  const [busy, setBusy] = useState(false);
  const [busyDocumentId, setBusyDocumentId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [response, documentResponse, onboardingResponse] = await Promise.all([
      adminFetch(`/api/admin/chef-reviews/${applicationId}`, { cache: "no-store" }),
      adminFetch(`/api/admin/chef-reviews/${applicationId}/evidence-status`, { cache: "no-store" }),
      onboardingV2Enabled ? adminFetch(`/api/admin/chef-onboarding/applications/${applicationId}`, { cache: "no-store" }) : Promise.resolve(null),
    ]);
    const body = await response.json().catch(() => null);
    if (response.status === 401) throw new Error("Administrator session expired.");
    if (response.status === 403) throw new Error("Administrator access is required.");
    if (response.status === 404) throw new Error("Chef application was not found.");
    if (!response.ok) throw new Error("Chef application is temporarily unavailable.");
    setItem(body as AdminChefApplication);
    if (onboardingResponse) {
      const metadata = parseOnboardingState(await onboardingResponse.json().catch(() => null));
      setOnboarding(onboardingResponse.ok ? metadata : null);
    }

    const parsedDocuments = parseAdminChefDocuments(await documentResponse.json().catch(() => null));
    if (documentResponse.ok && parsedDocuments) {
      setDocuments(parsedDocuments);
      setDocumentsAvailable(true);
      setMessage("");
      return;
    }
    setDocuments([]);
    setDocumentsAvailable(false);
    setMessage("Application details loaded, but document decision state is temporarily unavailable. Approval is disabled until it can be verified.");
  }, [applicationId, onboardingV2Enabled]);

  useEffect(() => {
    void load().catch(error => setMessage(error instanceof Error ? error.message : "Chef application is unavailable."));
  }, [load]);

  const REQUIREMENTS: readonly (readonly [string, string])[] = onboarding && !onboarding.legacy
    ? onboarding.requiredDocuments.map(type => {
        const proof = PROOF_OPTIONS.find(([key]) => key === onboarding.details?.proofKind)?.[1] ?? "Selected document";
        const labels: Record<string, string> = { TAX_ID_CARD: "PAN card", SELECTED_PROOF_FRONT: proof + (onboarding.details?.proofKind === "PAN" || onboarding.details?.proofKind === "BANK_STATEMENT" ? "" : " — front"),
          SELECTED_PROOF_BACK: proof + " — back", KITCHEN_PHOTO_1: "Kitchen photo 1", KITCHEN_PHOTO_2: "Kitchen photo 2", FSSAI_LICENSE: "FSSAI registration / licence" };
        return [type, labels[type] ?? type] as const;
      }) : LEGACY_REQUIREMENTS;
  const documentByType = useMemo(() => new Map(documents.map(document => [document.documentType, document])), [documents]);
  const uploadedCount = REQUIREMENTS.filter(([type]) => documentByType.has(type)).length;
  const approvedCount = REQUIREMENTS.filter(([type]) => documentByType.get(type)?.status === "APPROVED").length;
  const canReviewDocuments = item?.status === "PENDING" || item?.status === "APPROVED" && Boolean(onboarding && !onboarding.legacy && onboarding.submitted);
  const allApproved = documentsAvailable && (!onboardingV2Enabled || Boolean(onboarding)) &&
    (!onboarding || onboarding.legacy || onboarding.submitted) && REQUIREMENTS.length > 0 && approvedCount === REQUIREMENTS.length;

  const v2 = Boolean(onboarding && !onboarding.legacy);
  const checklist: [boolean, string][] = [
    ...(v2 ? [[Boolean(onboarding?.submitted), "Chef has submitted the application"] as [boolean, string]] : []),
    [documentsAvailable && approvedCount === REQUIREMENTS.length && REQUIREMENTS.length > 0, `Every required document approved (${approvedCount}/${REQUIREMENTS.length})`],
  ];
  async function onboardingAction(action:"START_REVIEW"|"REQUEST_INFORMATION"|"VERIFY_FSSAI") {
    if(!onboarding || busy) return;
    setBusy(true);setMessage("");
    try {
      const response=await adminFetch(`/api/admin/chef-onboarding/applications/${applicationId}/review`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({expectedVersion:onboarding.version,action,reason:reviewNote,fssaiNumber:onboarding.details?.fssaiNumber,sections:action==="REQUEST_INFORMATION"?correctionSections:null})});
      const data=await response.json().catch(()=>null) as {message?:string}|null;
      if(!response.ok) throw new Error(data?.message??"Review action failed. Reload this application.");
      await load();setReviewNote("");setCorrectionSections([]);setMessage("Review action saved.");
    } catch(error) {setMessage(error instanceof Error?error.message:"Review action failed.");}
    finally {setBusy(false);}
  }
  async function decideApplication(action: "approve" | "reject") {
    if (action === "reject" && !applicationReason.trim()) {
      setMessage("A whole-application rejection reason is required.");
      return;
    }
    if (action === "approve" && !allApproved) {
      setMessage("Application approval is blocked until all required documents are individually approved.");
      return;
    }
    if (action === "approve" && !window.confirm("Confirm final Chef approval. All required documents have individual APPROVED decisions.")) return;
    if (action === "reject" && !window.confirm("Reject the entire Chef application? Use the document-level reject button instead when only one file needs replacement.")) return;

    setBusy(true);
    setMessage("");
    try {
      const response = await adminFetch(`/api/admin/chef-reviews/${applicationId}/${action}`, {
        method: "POST",
        headers: action === "reject" ? { "Content-Type": "application/json" } : undefined,
        body: action === "reject" ? JSON.stringify({ reason: applicationReason }) : undefined,
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(action === "approve" ? "Chef approval failed. Verify all required document decisions." : "Whole-application rejection failed.");
      setItem(body as AdminChefApplication);
      setApplicationReason("");
      await load();
      setMessage(action === "approve" ? "Chef application approved." : "Entire Chef application rejected.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Chef decision failed.");
    } finally {
      setBusy(false);
    }
  }

  async function decideDocument(document: AdminChefDocument, action: "approve" | "reject") {
    const reason = documentReasons[document.id]?.trim() ?? "";
    if (action === "reject" && reason.length < 3) {
      setMessage("Enter a reason for this document rejection. Only this file will need replacement.");
      return;
    }
    if (action === "approve" && !window.confirm(`Approve ${document.originalFileName}? This file will stay accepted and cannot be replaced through normal Chef upload.`)) return;

    setBusyDocumentId(document.id);
    setMessage("");
    try {
      const response = await adminFetch(
        `/api/admin/chef-reviews/${applicationId}/documents/${document.id}/${action}`,
        {
          method: "POST",
          headers: action === "reject" ? { "Content-Type": "application/json" } : undefined,
          body: action === "reject" ? JSON.stringify({ reason }) : undefined,
        },
      );
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { code?: string } | null;
        throw new Error(body?.code === "DOCUMENT_NOT_AWAITING_REVIEW" ? "This document has already received a decision. Refresh the application." : `Document ${action} failed.`);
      }
      setDocumentReasons(current => ({ ...current, [document.id]: "" }));
      await load();
      setMessage(action === "approve" ? "Document approved. The Chef will not need to upload it again." : "Document rejected. Only this document must be replaced by the Chef.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Document decision failed.");
    } finally {
      setBusyDocumentId(null);
    }
  }

  if (!item) return <section className="rounded-[28px] bg-[#FFF8EC] p-6 text-slate-950"><p role="status">{message}</p></section>;

  return <div className="space-y-6">
    <section className="rounded-[30px] bg-[#FFF8EC] p-6 text-slate-950 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-[#6930CA]">{item.referenceCode ? `${item.referenceCode} · ` : ""}{item.status}</p><h2 className="mt-2 text-3xl font-bold">{item.firstName} {item.lastName}</h2><p className="mt-2 text-sm text-slate-600">{item.email} · {item.phoneNumber}</p></div>
        {/* submittedAt is set when the kitchen is first saved, then again at each submission. */}
        <span className="text-sm text-slate-500">{!v2 || onboarding?.submitted ? "Submitted" : onboarding?.progress?.status === "MORE_INFORMATION_REQUIRED" ? "Sent back for changes · last submitted" : "Not submitted yet · started"} {new Date(item.submittedAt).toLocaleString("en-IN")}</span>
      </div>
      <p className="mt-5 text-sm leading-6">{item.addressLine1}{item.addressLine2 ? `, ${item.addressLine2}` : ""}{item.landmark ? `, ${item.landmark}` : ""}<br />{item.city}, {item.state} {item.postalCode ?? ""}</p>
      {item.rejectionReason && <div className="mt-5 rounded-2xl bg-red-50 p-4 text-sm text-red-900"><strong>Whole-application rejection reason</strong><p className="mt-2">{item.rejectionReason}</p></div>}
    </section>

    {onboarding && !onboarding.legacy && onboarding.details ? <section className="rounded-[30px] bg-white p-6 text-slate-950 sm:p-8">
      <h2 className="text-xl font-bold">Saved kitchen and onboarding details</h2>
      <p className="mt-3 text-sm">{onboarding.details.kitchenName} · Date of birth: {onboarding.details.dateOfBirth}</p>
      <p className="mt-2 text-sm">FSSAI number: {onboarding.details.fssaiNumber || "Not added yet (the Chef adds it before a dish goes live)"} · Preferred language: {onboarding.details.language}</p>
      <p className="mt-2 whitespace-pre-wrap text-sm">{onboarding.details.kitchenDescription}</p>
      <p className="mt-3 text-sm">Review status: {onboarding.progress?.status} · FSSAI: {onboarding.progress?.fssaiVerified ? "Verified by reviewer" : onboarding.details.fssaiNumber ? "Verification required" : "Not added yet"}</p>
      {onboarding.progress?.sections?.length ? <p className="mt-2 text-sm">Sections the Chef must update: {onboarding.progress.sections.map(section => CHEF_SECTION_LABELS[section as keyof typeof CHEF_SECTION_LABELS] ?? section).join(", ")}</p> : null}
      {onboarding.callbackRequest ? <p className="mt-2 text-sm">FSSAI callback: {onboarding.callbackRequest.caseNumber} · {onboarding.callbackRequest.status}</p> : null}
      {onboarding.submitted && !onboarding.legacy ? <div className="mt-4 space-y-3">
        <label className="block text-sm">Correction reason or FSSAI verification evidence<textarea aria-label="Onboarding review evidence" className="mt-2 w-full rounded-xl border p-3" value={reviewNote} maxLength={2000} onChange={event=>setReviewNote(event.target.value)} /></label>
        {item.status!=="APPROVED" ? <fieldset className="text-sm"><legend className="font-bold">Sections the Chef must update (needed to request information)</legend><div className="mt-2 flex flex-wrap gap-4">{CORRECTION_SECTIONS.filter(section => section !== "bank" || onboarding.bankEnrollmentRequired).map(section => <label key={section} className="inline-flex items-center gap-2"><input type="checkbox" checked={correctionSections.includes(section)} onChange={event => setCorrectionSections(current => event.target.checked ? [...current, section] : current.filter(value => value !== section))} />{CHEF_SECTION_LABELS[section]}</label>)}</div></fieldset> : null}
        <div className="flex flex-wrap gap-3">{item.status!=="APPROVED" ? <><button disabled={busy} className="rounded-xl border border-[#d9cfdf] bg-white px-4 py-2 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40" onClick={()=>void onboardingAction("START_REVIEW")}>Start review</button><button disabled={busy || reviewNote.trim().length<3 || correctionSections.length===0} className="rounded-xl border border-[#d9cfdf] bg-white px-4 py-2 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40" onClick={()=>void onboardingAction("REQUEST_INFORMATION")}>Request information</button></> : null}<button disabled={busy || reviewNote.trim().length<3 || onboarding.progress?.fssaiVerified || !onboarding.details.fssaiNumber} className="rounded-xl border border-[#d9cfdf] bg-white px-4 py-2 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40" onClick={()=>void onboardingAction("VERIFY_FSSAI")}>Record verified FSSAI number</button></div>
      </div> : null}
    </section> : null}

    <section className="rounded-[30px] bg-white p-6 text-slate-950 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-[#6930CA]">Document review</p><h2 className="mt-1 text-2xl font-bold">Review each document independently</h2><p className="mt-2 max-w-2xl text-sm text-slate-600">Open each file, then approve or reject that specific document. Rejecting one file keeps the application pending and preserves every document already approved.</p></div>
        <div className="min-w-[220px] rounded-2xl bg-[#FFF8EC] p-4"><div className="flex justify-between gap-3 text-sm"><strong>{approvedCount}/{REQUIREMENTS.length} approved</strong><span>{uploadedCount}/{REQUIREMENTS.length} uploaded</span></div><div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-[#6930CA] transition-[width] duration-500" style={{ width: `${Math.round(approvedCount / REQUIREMENTS.length * 100)}%` }} /></div></div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        {REQUIREMENTS.map(([type, label]) => {
          const document = documentByType.get(type);
          if (!document) {
            return <article key={type} className="rounded-2xl border border-amber-200 bg-amber-50 p-4"><div className="flex items-start gap-3"><CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" /><div><strong>{label}</strong><p className="mt-1 text-sm text-amber-800">Missing — Chef must upload this item.</p></div></div></article>;
          }
          const decisionBusy = busyDocumentId === document.id;
          return <article key={type} className={`rounded-2xl border p-4 ${statusStyle(document.status)}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex gap-3">{document.status === "APPROVED" ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" /> : document.status === "REJECTED" ? <XCircle className="mt-0.5 h-5 w-5 shrink-0" /> : <CircleAlert className="mt-0.5 h-5 w-5 shrink-0" />}<div><strong>{label}</strong><p className="mt-1 text-sm opacity-80">{document.originalFileName} · {bytes(document.fileSizeBytes)}</p>{document.reviewedAt && <p className="mt-1 text-xs opacity-70">Reviewed {new Date(document.reviewedAt).toLocaleString("en-IN")}</p>}</div></div>
              <span className="rounded-full bg-white px-3 py-1 text-xs font-bold">{document.status}</span>
            </div>

            {document.status === "REJECTED" && <div className="mt-4 rounded-xl bg-white/80 p-3 text-sm"><strong>Replacement requested</strong><p className="mt-1">{document.reviewReason || "No reason returned."}</p><p className="mt-2 text-xs opacity-75">The Chef replaces only this document. Other APPROVED documents remain accepted.</p></div>}

            <div className="mt-4 flex flex-wrap gap-2">
              <a target="_blank" rel="noopener noreferrer" href={`/api/admin/chef-reviews/${item.id}/documents/${document.id}/content`} className="inline-flex rounded-xl bg-[#6930CA] px-4 py-2 text-sm font-bold text-white">Open document</a>
              {canReviewDocuments && document.status === "UPLOADED" && <button disabled={decisionBusy} onClick={() => void decideDocument(document, "approve")} className="rounded-xl bg-green-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">Approve document</button>}
            </div>

            {item.status === "PENDING" && document.status === "UPLOADED" && <div className="mt-4 border-t border-black/10 pt-4"><label className="text-sm font-bold">Reject only this document<textarea value={documentReasons[document.id] ?? ""} maxLength={1000} onChange={event => setDocumentReasons(current => ({ ...current, [document.id]: event.target.value }))} placeholder="Explain what is wrong with this file and what the Chef should replace" className="mt-2 min-h-20 w-full rounded-xl border border-black/10 bg-white p-3 text-slate-950" /></label><button disabled={decisionBusy || (documentReasons[document.id]?.trim().length ?? 0) < 3} onClick={() => void decideDocument(document, "reject")} className="mt-2 rounded-xl bg-red-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">Reject this document only</button></div>}
          </article>;
        })}
      </div>

      {!documentsAvailable && <p className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Document decision state could not be verified. Final approval is fail-closed until this check succeeds.</p>}
      {allApproved && <p className="mt-4 rounded-2xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-900">All required documents are individually approved. {item.status === "APPROVED" ? "The added onboarding evidence is complete; the existing Chef approval stays valid." : "The Chef application is eligible for final application-level approval."}</p>}
    </section>

    {item.status === "PENDING" && <section className="rounded-[30px] border border-red-100 bg-white p-6 text-slate-950 sm:p-8">
      <h2 className="text-2xl font-bold">Final application decision</h2>
      <p className="mt-2 text-sm text-slate-600">Use document-level rejection above when only one file is incorrect. Use the red action below only when the <strong>entire Chef application</strong> must be rejected.</p>
      <ul className="mt-4 space-y-1 text-sm" aria-label="Approval checklist">{checklist.map(([done,label]) => <li key={label} className="flex items-center gap-2">{done ? <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" /> : <CircleAlert className="h-4 w-4 text-amber-700" aria-hidden="true" />}<span>{done ? "Done: " : "Needed: "}{label}</span></li>)}</ul>
      <div className="mt-5 flex flex-wrap gap-3"><button disabled={busy || !allApproved} onClick={() => void decideApplication("approve")} className="rounded-2xl bg-green-700 px-5 py-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">Approve Chef application</button></div>
      <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-5"><label className="block text-sm font-bold text-red-950">Whole-application rejection reason<textarea value={applicationReason} maxLength={1000} onChange={event => setApplicationReason(event.target.value)} placeholder="Use only for an application-level problem, not a single bad document" className="mt-2 min-h-28 w-full rounded-2xl bg-white p-4 text-slate-950" /></label><button disabled={busy || !applicationReason.trim()} onClick={() => void decideApplication("reject")} className="mt-3 rounded-2xl bg-red-700 px-5 py-3 font-bold text-white disabled:opacity-50">Reject entire application</button></div>
    </section>}

    {message && <p className="rounded-2xl bg-[#FFF8EC] p-4 text-slate-950" role="status">{message}</p>}
  </div>;
}
