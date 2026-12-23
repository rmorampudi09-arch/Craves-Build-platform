import { AdminPageIntro } from "@/features/admin/shell/components/admin-page-intro";
import { AdminOfficeMeals } from "@/features/admin/advanced/components/admin-office-meals";

export const metadata = { title: "Office meals | Craves Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function AdminOfficeMealsPage() {
  return <div className="space-y-7">
    <AdminPageIntro eyebrow="Customers" title="Office meals" description="Companies that pay part of their people's meals, and the rules for party orders. Platform and Payments admins change them; Support and Audit admins can look." />
    <AdminOfficeMeals />
  </div>;
}
