"use client";

import { useEffect, useState } from "react";
import { sessionFetch } from "@/shared/lib/session-fetch";
import { formatInr } from "@/features/chef/components/chef-ui";
import { chefRefundDeductionsSchema, type ChefRefundDeductions as Deductions } from "@/features/admin/finance/lib/finance-contract";
import { format, messages } from "@/shared/i18n/language";
import { useLanguage, useText } from "@/shared/i18n/language-context";

const TEXT = messages({
  en: { title: "Refunds taken from your earnings", why: "Craves refunded these orders to the customer and found the problem was with the order from your kitchen. Call support if you think one is wrong.",
    total: "Total", owed: "Will come out of your next payout", order: "Order {id}", taken: "Taken from a payout", next: "From your next payout" },
  te: { title: "మీ సంపాదన నుండి తీసిన రీఫండ్‌లు", why: "ఈ ఆర్డర్‌లకు Craves కస్టమర్‌కు డబ్బు తిరిగి ఇచ్చింది; సమస్య మీ కిచెన్ ఆర్డర్‌లో ఉందని తేలింది. ఏదైనా తప్పు అనిపిస్తే సపోర్ట్‌కు కాల్ చేయండి.",
    total: "మొత్తం", owed: "మీ తదుపరి చెల్లింపు నుండి తీస్తారు", order: "ఆర్డర్ {id}", taken: "చెల్లింపు నుండి తీశారు", next: "తదుపరి చెల్లింపు నుండి" },
  kn: { title: "ನಿಮ್ಮ ಗಳಿಕೆಯಿಂದ ತೆಗೆದ ರೀಫಂಡ್‌ಗಳು", why: "ಈ ಆರ್ಡರ್‌ಗಳಿಗೆ Craves ಗ್ರಾಹಕರಿಗೆ ಹಣ ಹಿಂತಿರುಗಿಸಿದೆ; ಸಮಸ್ಯೆ ನಿಮ್ಮ ಅಡುಗೆಮನೆಯ ಆರ್ಡರ್‌ನಲ್ಲಿತ್ತು ಎಂದು ಕಂಡುಬಂದಿದೆ. ಯಾವುದಾದರೂ ತಪ್ಪು ಅನಿಸಿದರೆ ಸಪೋರ್ಟ್‌ಗೆ ಕರೆ ಮಾಡಿ.",
    total: "ಒಟ್ಟು", owed: "ನಿಮ್ಮ ಮುಂದಿನ ಪಾವತಿಯಿಂದ ತೆಗೆಯಲಾಗುತ್ತದೆ", order: "ಆರ್ಡರ್ {id}", taken: "ಪಾವತಿಯಿಂದ ತೆಗೆಯಲಾಗಿದೆ", next: "ಮುಂದಿನ ಪಾವತಿಯಿಂದ" },
});

/** Shown only to a chef who has a refund deduction; a chef with none, or a failed read, sees nothing here. */
export function ChefRefundDeductions() {
  const text = useText(TEXT);
  const { language } = useLanguage();
  const [data, setData] = useState<Deductions | null>(null);
  useEffect(() => {
    let active = true;
    sessionFetch("/api/chef/finance/refund-deductions", { cache: "no-store" })
      .then(async response => (response.ok ? chefRefundDeductionsSchema.safeParse(await response.json()) : null))
      .then(parsed => { if (active && parsed?.success) setData(parsed.data); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);
  if (!data || data.items.length === 0) return null;
  const day = new Intl.DateTimeFormat(language === "en" ? "en-IN" : `${language}-IN`, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  return <section className="grid gap-3" aria-label={text.title}>
    <p className="font-semibold text-[#1A1A1A]">{text.title}</p>
    <p className="text-[0.8125rem] leading-5 text-[#6B6B6B]">{text.why}</p>
    <dl className="divide-y divide-[#E3E6EA] text-[0.875rem]">
      {data.items.map(item => <div key={`${item.chefOrderId}-${item.decidedAt}`} className="flex flex-wrap justify-between gap-2 py-2.5">
        <dt className="text-[#1A1A1A]">{format(text.order, { id: item.chefOrderId.slice(0, 8).toUpperCase() })} · {day.format(new Date(item.decidedAt))}<span className="block text-[0.8125rem] text-[#6B6B6B]">{item.taken ? text.taken : text.next}</span></dt>
        <dd className="chef-amount font-semibold">−{formatInr(item.amount)}</dd>
      </div>)}
      <div className="flex flex-wrap justify-between gap-2 py-2.5"><dt className="font-semibold">{text.total}</dt><dd className="chef-amount font-semibold">−{formatInr(data.total)}</dd></div>
      {data.owed !== "0.00" && <div className="flex flex-wrap justify-between gap-2 py-2.5"><dt>{text.owed}</dt><dd className="chef-amount font-semibold">−{formatInr(data.owed)}</dd></div>}
    </dl>
  </section>;
}
