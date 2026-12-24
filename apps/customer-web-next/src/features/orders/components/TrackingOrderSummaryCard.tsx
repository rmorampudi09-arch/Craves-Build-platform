import type { CustomerOrder } from "@/features/orders/lib/order-contract";
import { chosenOptionsText } from "@/shared/lib/order-options";
import { OrderBill } from "@/shared/ui/data-display/OrderBill";

/** What is on its way, and the bill as one number. Each dish's price is on the order page. */
export function TrackingOrderSummaryCard({ order }: { order: CustomerOrder }) {
  return (
    <section className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-[0_3px_10px_rgba(0,0,0,0.05)]">
      <h3 className="text-lg font-semibold text-[#1A1A1A]">{order.kitchenName}</h3>

      <ul className="mt-2 space-y-1.5 text-sm text-[#1A1A1A]">
        {order.items.map((item) => (
          <li key={item.id}>
            <span className="font-semibold tabular-nums">{item.quantity} ×</span> {item.itemName}
            {item.chosenOptions ? <span className="block text-[#6B6B6B]">{chosenOptionsText(item.chosenOptions)}</span> : null}
          </li>
        ))}
      </ul>

      <div className="mt-4 border-t border-[#E5E7EB] pt-4">
        <OrderBill bill={order} label="Total" />
      </div>
    </section>
  );
}

export default TrackingOrderSummaryCard;
