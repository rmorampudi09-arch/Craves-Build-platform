import { AdminPageIntro } from "@/features/admin/shell/components/admin-page-intro";
import { AdminCoupons } from "@/features/admin/coupons/components/admin-coupons";

export const metadata = { title: "Coupons | Craves Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function AdminCouponsPage() {
  return <div className="space-y-7">
    <AdminPageIntro eyebrow="Customers" title="Coupons" description="Coupon codes and offers customers use at checkout. One coupon per order. Platform and Payments admins create and change them; Support and Audit admins can look. Coupons are never deleted: pause or end them." />
    <AdminCoupons />
  </div>;
}
