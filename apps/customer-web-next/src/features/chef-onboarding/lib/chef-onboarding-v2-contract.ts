import { parseChefApplication, type ChefApplication } from "./chef-application-contract.ts";
import {
  parseChefEvidenceList,
  type ChefEvidenceMetadata,
} from "./chef-application-evidence-contract.ts";
import { messages } from "../../../shared/i18n/language.ts";

export const ONBOARDING_LANGUAGES = [
  ["en", "English"],
  ["as", "অসমীয়া"],
  ["bn", "বাংলা"],
  ["brx", "बड़ो"],
  ["doi", "डोगरी"],
  ["gu", "ગુજરાતી"],
  ["hi", "हिन्दी"],
  ["kn", "ಕನ್ನಡ"],
  ["ks", "کٲشُر"],
  ["kok", "कोंकणी"],
  ["mai", "मैथिली"],
  ["ml", "മലയാളം"],
  ["mni", "মৈতৈলোন্"],
  ["mr", "मराठी"],
  ["ne", "नेपाली"],
  ["or", "ଓଡ଼ିଆ"],
  ["pa", "ਪੰਜਾਬੀ"],
  ["sa", "संस्कृतम्"],
  ["sat", "ᱥᱟᱱᱛᱟᱲᱤ"],
  ["sd", "سنڌي"],
  ["ta", "தமிழ்"],
  ["te", "తెలుగు"],
  ["ur", "اردو"],
] as const;
export const PROOF_OPTIONS = [
  ["AADHAAR", "Aadhaar card"],
  ["PAN", "PAN card"],
  ["BANK_STATEMENT", "Bank statement"],
  ["OTHER_GOVERNMENT_ID", "Other government ID"],
] as const;
export type ProofKind = (typeof PROOF_OPTIONS)[number][0];
/** Proof names in the chef's language; PROOF_OPTIONS keeps the English that admin screens show. */
export const PROOF_LABELS = messages({
  en: Object.fromEntries(PROOF_OPTIONS) as Record<ProofKind, string>,
  te: {
    AADHAAR: "ఆధార్ కార్డు",
    PAN: "PAN కార్డు",
    BANK_STATEMENT: "బ్యాంక్ స్టేట్‌మెంట్",
    OTHER_GOVERNMENT_ID: "వేరే ప్రభుత్వ గుర్తింపు కార్డు",
  },
  kn: {
    AADHAAR: "ಆಧಾರ್ ಕಾರ್ಡ್",
    PAN: "PAN ಕಾರ್ಡ್",
    BANK_STATEMENT: "ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್",
    OTHER_GOVERNMENT_ID: "ಬೇರೆ ಸರ್ಕಾರಿ ಗುರುತಿನ ಚೀಟಿ",
  },
});
export type OnboardingStep =
  | "personal"
  | "kitchen"
  | "kitchen-photos"
  | "fssai"
  | "documents"
  | "review"
  | "waiting"
  | "legacy";
export type OnboardingDetails = {
  email: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  kitchenName: string;
  kitchenDescription: string;
  addressLine1: string;
  addressLine2: string;
  landmark: string;
  city: string;
  state: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  proofKind: ProofKind | null;
  otherGovernmentId: string;
  fssaiNumber: string;
  language: string;
  /** Other government ID only: false when the document has no back side. */
  proofHasBack: boolean | null;
};
export const CORRECTION_SECTIONS = ["personal", "kitchen", "documents", "bank"] as const;
export type CallbackRequest = { caseNumber: string; status: "OPEN" | "CONTACTED" | "RESOLVED"; requestedAt: string };
export type OnboardingState = {
  enabled: boolean;
  legacy: boolean;
  version: number;
  resumeStep: OnboardingStep;
  submitted: boolean;
  bankEnrollmentRequired?: boolean;
  phoneNumber: string;
  details: OnboardingDetails | null;
  application: ChefApplication;
  documents: ChefEvidenceMetadata[];
  requiredDocuments: string[];
  supportPhone: string;
  supportEmail: string;
  progress?: {status: string; reason: string | null; nextAction: string; fssaiVerified: boolean; termsVersion: string; sections?: string[]};
  callbackRequest?: CallbackRequest | null;
};
/** Craves has verified the FSSAI number that is saved now; only then can a dish go live. */
export function fssaiVerified(state: Pick<OnboardingState, "details" | "progress">): boolean {
  return /^[0-9]{14}$/.test(state.details?.fssaiNumber ?? "") && state.progress?.fssaiVerified === true;
}
export type LearningContent = {
  id: string;
  language: string;
  title: string;
  kind: "ARTICLE" | "VIDEO";
  body: string | null;
  published: boolean;
  ready: boolean;
  version: number;
  contentType: string | null;
  fileSizeBytes: number | null;
  createdAt: string;
};
export const EMPTY_ONBOARDING: OnboardingDetails = {
  email: "",
  firstName: "",
  lastName: "",
  dateOfBirth: "",
  kitchenName: "",
  kitchenDescription: "",
  addressLine1: "",
  addressLine2: "",
  landmark: "",
  city: "",
  state: "",
  postalCode: "",
  latitude: null,
  longitude: null,
  proofKind: null,
  otherGovernmentId: "",
  fssaiNumber: "",
  language: "en",
  proofHasBack: null,
};
/** A new application needs the PAN card and a second government ID; chefs registered before that rule keep one proof. */
export function panRequired(state: Pick<OnboardingState, "requiredDocuments"> | null): boolean {
  return Boolean(state?.requiredDocuments.includes("TAX_ID_CARD"));
}
/** With the PAN card asked separately, the chosen proof has to be another government ID. */
export function proofChoices(state: Pick<OnboardingState, "requiredDocuments"> | null) {
  return panRequired(state)
    ? PROOF_OPTIONS.filter(([key]) => key === "AADHAAR" || key === "OTHER_GOVERNMENT_ID")
    : PROOF_OPTIONS;
}
export function proofNeedsBack(proof: ProofKind | null, hasBack: boolean | null = null): boolean {
  return proof === "AADHAAR" || (proof === "OTHER_GOVERNMENT_ID" && hasBack !== false);
}
function parseCallback(value: unknown): CallbackRequest | null | undefined {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  return typeof raw.caseNumber === "string" && raw.caseNumber.length <= 40 &&
    (raw.status === "OPEN" || raw.status === "CONTACTED" || raw.status === "RESOLVED") &&
    typeof raw.requestedAt === "string" && !Number.isNaN(Date.parse(raw.requestedAt))
    ? { caseNumber: raw.caseNumber, status: raw.status, requestedAt: raw.requestedAt }
    : undefined;
}
const steps = new Set<OnboardingStep>([
  "personal",
  "kitchen",
  "kitchen-photos",
  "fssai",
  "documents",
  "review",
  "waiting",
  "legacy",
]);
export function parseOnboardingState(value: unknown): OnboardingState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const application = parseChefApplication(raw.application);
  const documents = parseChefEvidenceList(raw.documents);
  if (
    !application ||
    !documents ||
    typeof raw.enabled !== "boolean" ||
    typeof raw.legacy !== "boolean" ||
    typeof raw.submitted !== "boolean" ||
    (raw.bankEnrollmentRequired !== undefined && typeof raw.bankEnrollmentRequired !== "boolean") ||
    typeof raw.version !== "number" ||
    !Number.isSafeInteger(raw.version) ||
    raw.version < 0 ||
    !steps.has(raw.resumeStep as OnboardingStep) ||
    typeof raw.phoneNumber !== "string" ||
    typeof raw.supportPhone !== "string" ||
    !/^[+0-9]{10,15}$/.test(raw.supportPhone) ||
    typeof raw.supportEmail !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.supportEmail) ||
    !Array.isArray(raw.requiredDocuments) ||
    raw.requiredDocuments.some((x) => typeof x !== "string")
  )
    return null;
  let details: OnboardingDetails | null = null;
  if (raw.details != null) {
    if (typeof raw.details !== "object" || Array.isArray(raw.details)) return null;
    const d = raw.details as Record<string, unknown>;
    const next = { ...EMPTY_ONBOARDING };
    for (const key of Object.keys(EMPTY_ONBOARDING) as (keyof OnboardingDetails)[]) {
      if (key === "latitude" || key === "longitude" || key === "proofKind" || key === "proofHasBack") continue;
      if (d[key] != null && typeof d[key] !== "string") return null;
      Object.assign(next, { [key]: d[key] ?? "" });
    }
    if (
      d.latitude != null &&
      (typeof d.latitude !== "number" || !Number.isFinite(d.latitude) || Math.abs(d.latitude) > 90)
    )
      return null;
    if (
      d.longitude != null &&
      (typeof d.longitude !== "number" ||
        !Number.isFinite(d.longitude) ||
        Math.abs(d.longitude) > 180)
    )
      return null;
    if (d.proofKind != null && !PROOF_OPTIONS.some(([key]) => key === d.proofKind)) return null;
    if (d.proofHasBack != null && typeof d.proofHasBack !== "boolean") return null;
    if (!ONBOARDING_LANGUAGES.some(([key]) => key === next.language)) return null;
    details = {
      ...next,
      latitude: (d.latitude ?? null) as number | null,
      longitude: (d.longitude ?? null) as number | null,
      proofKind: (d.proofKind ?? null) as ProofKind | null,
      proofHasBack: (d.proofHasBack ?? null) as boolean | null,
    };
  }
  const callbackRequest = parseCallback(raw.callbackRequest);
  if (callbackRequest === undefined) return null;
  const progress = raw.progress && typeof raw.progress === "object" && !Array.isArray(raw.progress)
    ? (raw.progress as Record<string, unknown>) : null;
  return {
    enabled: raw.enabled,
    legacy: raw.legacy,
    version: raw.version,
    resumeStep: raw.resumeStep as OnboardingStep,
    submitted: raw.submitted,
    bankEnrollmentRequired: raw.bankEnrollmentRequired !== false,
    phoneNumber: raw.phoneNumber,
    details,
    application,
    documents,
    requiredDocuments: raw.requiredDocuments as string[],
    supportPhone: raw.supportPhone,
    supportEmail: raw.supportEmail,
    callbackRequest,
    ...(progress &&
      typeof progress.status === "string" &&
      typeof progress.nextAction === "string" &&
      typeof progress.fssaiVerified === "boolean" &&
      typeof progress.termsVersion === "string" &&
      (progress.reason === null || typeof progress.reason === "string")
      ? {
          progress: {
            ...(progress as Omit<NonNullable<OnboardingState["progress"]>, "sections">),
            // Older services omit sections; unknown names are dropped rather than trusted.
            sections: Array.isArray(progress.sections)
              ? CORRECTION_SECTIONS.filter((section) => (progress.sections as unknown[]).includes(section))
              : [],
          },
        }
      : {}),
  };
}

