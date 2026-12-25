import { AdminPageIntro } from "@/features/admin/shell/components/admin-page-intro";
import { AdminAccess } from "@/features/admin/access/components/admin-access";

export const metadata = { title: "Admin access | Craves Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function AdminAccessPage() {
  return <div className="space-y-7"><AdminPageIntro eyebrow="Access" title="Admin access"
    description="Give a person access to the FSSAI desk or an admin role, or remove it. Every change is confirmed with an OTP sent to your own mobile." />
    <AdminAccess /></div>;
}
