import { AdminPageIntro } from "@/features/admin/shell/components/admin-page-intro";
import { AdminPartnerOffers } from "@/features/admin/advanced/components/admin-partner-offers";

export const metadata = { title: "Partner offers | Craves Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function AdminPartnerOffersPage() {
  return <div className="space-y-7">
    <AdminPageIntro eyebrow="Customers" title="Partner offers" description="Offers from other companies that customers get after a paid order. Platform and Operations admins change them; Support and Audit admins can look." />
    <AdminPartnerOffers />
  </div>;
}
