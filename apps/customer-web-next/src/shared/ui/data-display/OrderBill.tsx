import { ChevronDown } from "lucide-react";

/** The amounts order-service sends with a checkout and with an order. */
export type BillAmounts = {
  currency: string;
  foodSubtotal: number;
  deliveryFee: number;
  platformFee: number;
  taxAmount: number;
  grandTotal: number;
};

/** Whole rupees stay whole, paise are never rounded away: this is exactly what Razorpay charges. */
export function billMoney(amount: number, currency = "INR"): string {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `₹${amount.toFixed(2)}`;
  }
}

/** The whole bill in one line: "Food ₹200 + delivery ₹40 + fees and taxes ₹21.99". */
export function billLine({ currency, foodSubtotal, deliveryFee, platformFee, taxAmount }: BillAmounts): string {
  const feesAndTaxes = Math.round((platformFee + taxAmount) * 100) / 100;
  return [
    `Food ${billMoney(foodSubtotal, currency)}`,
    deliveryFee > 0 ? `delivery ${billMoney(deliveryFee, currency)}` : null,
    feesAndTaxes > 0 ? `${platformFee > 0 ? "fees and taxes" : "taxes"} ${billMoney(feesAndTaxes, currency)}` : null,
  ]
    .filter(Boolean)
    .join(" + ");
}

/** One number, one line that says what it is made of, and every amount one tap away. */
export function OrderBill({ bill, label }: { bill: BillAmounts; label: string }) {
  const rows: [string, number][] = [
    ["Food", bill.foodSubtotal],
    ["Delivery", bill.deliveryFee],
    ["Platform fee", bill.platformFee],
    ["GST", bill.taxAmount],
  ];
  return (
    <details className="group text-[#1A1A1A]">
      <summary className="min-h-11 cursor-pointer list-none rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1A1A1A] [&::-webkit-details-marker]:hidden">
        <span className="flex items-center justify-between gap-4 text-base font-semibold">
          {label}
          <span className="flex items-center gap-1.5 text-xl font-bold tabular-nums">
            {billMoney(bill.grandTotal, bill.currency)}
            <ChevronDown
              className="h-5 w-5 shrink-0 text-[#6B6B6B] transition-transform duration-(--dur-micro) group-open:rotate-180 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </span>
        </span>
        <span className="mt-0.5 block text-balance text-[0.8125rem] leading-5 tabular-nums text-[#6B6B6B]">{billLine(bill)}</span>
      </summary>
      <dl className="mt-3 space-y-2 border-t border-[#E5E7EB] pt-3 text-sm text-[#4A4A4A]">
        {rows.map(([name, amount]) =>
          amount > 0 ? (
            <div key={name} className="flex justify-between gap-4">
              <dt>{name}</dt>
              <dd className="tabular-nums">{billMoney(amount, bill.currency)}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </details>
  );
}
