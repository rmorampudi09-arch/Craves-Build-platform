import { AdminPageIntro } from "@/features/admin/shell/components/admin-page-intro";
import { AdminChefFollowUps } from "@/features/admin/chef-review/components/admin-chef-follow-ups";

export const metadata = { title: "Follow-up calls | Craves Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function ChefFollowUpsPage() {
  return <div className="space-y-7"><AdminPageIntro eyebrow="Kitchens" title="Follow-up calls"
    description="Chefs who started applying and stopped. The voice assistant rings them once a day at most, helps them finish and notes what they said." />
    <AdminChefFollowUps /></div>;
}
