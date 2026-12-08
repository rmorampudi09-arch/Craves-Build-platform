"use client";

import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { messages } from "@/shared/i18n/language";
import { useText } from "@/shared/i18n/language-context";
import { readPhoto, type OcrMenuItem } from "@/shared/lib/ocr-contract";

const TEXT = messages({
  en: { read: "Read dishes from a menu photo", reading: "Reading the photo…", found: "Dishes read from the photo", hint: "Choose a dish to fill the form. Check every detail before you save: the reading can be wrong.",
    none: "No dishes could be read from this photo. Try a clearer photo, or add the dish by hand.", use: "Use", close: "Close this list" },
  te: { read: "మెనూ ఫోటో నుండి వంటకాలు చదవండి", reading: "ఫోటో చదువుతోంది…", found: "ఫోటో నుండి చదివిన వంటకాలు", hint: "ఫారం నింపడానికి ఒక వంటకాన్ని ఎంచుకోండి. సేవ్ చేసే ముందు ప్రతి వివరం చూడండి: చదివినది తప్పు కావచ్చు.",
    none: "ఈ ఫోటో నుండి వంటకాలు చదవలేకపోయాం. స్పష్టమైన ఫోటో తీయండి, లేదా వంటకాన్ని చేతితో జోడించండి.", use: "వాడండి", close: "ఈ జాబితా మూసివేయండి" },
  kn: { read: "ಮೆನು ಫೋಟೋದಿಂದ ಖಾದ್ಯಗಳನ್ನು ಓದಿ", reading: "ಫೋಟೋ ಓದುತ್ತಿದೆ…", found: "ಫೋಟೋದಿಂದ ಓದಿದ ಖಾದ್ಯಗಳು", hint: "ಫಾರ್ಮ್ ತುಂಬಲು ಒಂದು ಖಾದ್ಯವನ್ನು ಆರಿಸಿ. ಉಳಿಸುವ ಮೊದಲು ಪ್ರತಿ ವಿವರ ನೋಡಿ: ಓದಿದ್ದು ತಪ್ಪಾಗಿರಬಹುದು.",
    none: "ಈ ಫೋಟೋದಿಂದ ಖಾದ್ಯಗಳನ್ನು ಓದಲಾಗಲಿಲ್ಲ. ಸ್ಪಷ್ಟ ಫೋಟೋ ತೆಗೆಯಿರಿ, ಅಥವಾ ಖಾದ್ಯವನ್ನು ಕೈಯಿಂದ ಸೇರಿಸಿ.", use: "ಬಳಸಿ", close: "ಈ ಪಟ್ಟಿ ಮುಚ್ಚಿ" },
});

/**
 * A chef photographs a printed or handwritten menu (Telugu, English or another language); the dishes that could be read
 * are listed, and choosing one opens the normal dish form filled with its name, price and description. Nothing is
 * created from the reading alone.
 */
export function MenuPhotoReader({ disabled, onUse }: { disabled?: boolean; onUse: (dish: OcrMenuItem) => void }) {
  const text = useText(TEXT);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dishes, setDishes] = useState<OcrMenuItem[] | null>(null);
  const [message, setMessage] = useState("");
  async function read(file: File | undefined) {
    if (!file) return;
    setBusy(true); setMessage(""); setDishes(null);
    try {
      const result = await readPhoto("MENU", file);
      if (result.items.length === 0) setMessage(text.none); else setDishes(result.items);
    } catch (error) { setMessage(error instanceof Error ? error.message : text.none); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  return <div className="mt-3">
    <input ref={input} type="file" accept="image/jpeg,image/png" capture="environment" className="sr-only" aria-hidden="true" tabIndex={-1} onChange={event => void read(event.target.files?.[0])} />
    <button type="button" className="chef-btn" disabled={disabled || busy} onClick={() => input.current?.click()}>
      <Camera className="h-5 w-5" aria-hidden="true" /> {busy ? text.reading : text.read}
    </button>
    {message && <p role="status" className="mt-2 text-[0.875rem] leading-5 text-[#6B6B6B]">{message}</p>}
    {dishes && <section className="mt-3 rounded-xl border border-[#E5E5E5] bg-white p-4" aria-label={text.found}>
      <p className="font-semibold">{text.found}</p>
      <p className="mt-1 text-[0.875rem] leading-5 text-[#6B6B6B]">{text.hint}</p>
      <ul className="mt-3 grid gap-2">{dishes.map((dish, index) => <li key={`${index}-${dish.name}`} className="flex items-center justify-between gap-3 rounded-lg bg-[#F1F3F5] px-3 py-2">
        <span className="min-w-0"><span className="block truncate font-semibold">{dish.nameInEnglish || dish.name}</span>
          <span className="block truncate text-[0.875rem] text-[#6B6B6B]">{[dish.nameInEnglish ? dish.name : null, dish.price ? `₹${dish.price}` : null].filter(Boolean).join(" · ")}</span></span>
        <button type="button" className="chef-btn is-primary" disabled={disabled} onClick={() => onUse(dish)}>{text.use}</button></li>)}</ul>
      <button type="button" className="chef-btn mt-3" onClick={() => setDishes(null)}>{text.close}</button>
    </section>}
  </div>;
}
