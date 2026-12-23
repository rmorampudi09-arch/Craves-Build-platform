import { AdminPageIntro } from "@/features/admin/shell/components/admin-page-intro";
import { AdminOrderProblems } from "@/features/admin/advanced/components/admin-order-problems";

export const metadata = { title: "Order problems | Craves Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function AdminOrderProblemsPage() {
  return <div className="space-y-7">
    <AdminPageIntro eyebrow="Orders" title="Order problems" description="Problems customers reported about finished orders. Read both sides, then accept with or without a refund, or reject. Platform and Payments admins decide; other admins can look." />
    <AdminOrderProblems />
  </div>;
}
