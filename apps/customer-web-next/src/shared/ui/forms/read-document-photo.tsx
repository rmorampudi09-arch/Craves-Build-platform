"use client";

import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { messages } from "@/shared/i18n/language";
import { useText } from "@/shared/i18n/language-context";
import { readPhoto } from "@/shared/lib/ocr-contract";

const TEXT = messages({
  en: { reading: "Reading the photo…", check: "Check what was filled against your document: the reading can be wrong.", nothing: "This could not be read from the photo. Type it in." },
  te: { reading: "ఫోటో చదువుతోంది…", check: "నింపిన వివరాలను మీ పత్రంతో సరిచూడండి: చదివినది తప్పు కావచ్చు.", nothing: "ఈ ఫోటో నుండి చదవలేకపోయాం. టైప్ చేయండి." },
  kn: { reading: "ಫೋಟೋ ಓದುತ್ತಿದೆ…", check: "ತುಂಬಿದ ವಿವರಗಳನ್ನು ನಿಮ್ಮ ದಾಖಲೆಯೊಂದಿಗೆ ಪರಿಶೀಲಿಸಿ: ಓದಿದ್ದು ತಪ್ಪಾಗಿರಬಹುದು.", nothing: "ಈ ಫೋಟೋದಿಂದ ಓದಲಾಗಲಿಲ್ಲ. ಟೈಪ್ ಮಾಡಿ." },
});

/**
 * "Read it from a photo" for a chef's document. The fields that could be read are handed to the form, which says
 * whether it could use any of them. Nothing is saved by reading: the chef checks and can change every field.
 */
export function ReadDocumentPhoto({ label, disabled, className = "chef-btn", onRead }: { label: string; disabled?: boolean; className?: string; onRead: (fields: Record<string, string>) => boolean }) {
  const text = useText(TEXT);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function read(file: File | undefined) {
    if (!file) return;
    setBusy(true); setNote("");
    try { setNote(onRead((await readPhoto("CHEF_DOCUMENT", file)).fields) ? text.check : text.nothing); }
    catch (error) { setNote(error instanceof Error ? error.message : text.nothing); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  return <div>
    <input ref={input} type="file" accept="image/jpeg,image/png" className="sr-only" aria-hidden="true" tabIndex={-1} onChange={event => void read(event.target.files?.[0])} />
    <button type="button" className={className} disabled={disabled || busy} onClick={() => input.current?.click()}><Camera size={18} aria-hidden="true" /> {busy ? text.reading : label}</button>
    {note && <p role="status" className="mt-2 text-[0.875rem] leading-5 text-[#6B6B6B]">{note}</p>}
  </div>;
}
