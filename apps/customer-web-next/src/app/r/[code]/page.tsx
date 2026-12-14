import { notFound } from "next/navigation";
import { ChefInviteOpenApp } from "@/features/chef/components/chef-invite-open-app";
import { CHEF_REFERRAL_TERMS } from "@/features/chef/lib/chef-referral-terms";
import { INVITE_CODE, inviteAttributionKey, signInviteAttribution } from "@/features/chef/lib/server/invite-attribution";

// Each visit signs a fresh 30-day invite, so the page is never cached.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Join Craves as a home chef",
  description: "A Craves chef invited you to cook and sell from your own kitchen.",
  robots: { index: false, follow: false },
};

export default async function ChefInvitePage({ params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  if (!INVITE_CODE.test(code)) notFound();
  const key = inviteAttributionKey();

  return (
    <main className="min-h-screen bg-white pb-16">
      <div className="mx-auto max-w-md px-4 pt-10 md:px-6">
        <h1 className="text-2xl font-black text-[#1A1A1A]">Join Craves as a home chef</h1>
        <p className="mt-2 text-[0.9375rem] leading-6 text-[#4A4A4A]">
          A Craves chef invited you to cook from your own kitchen and sell to people nearby. Referral code{" "}
          <strong className="font-bold tracking-wide text-[#1A1A1A]">{code}</strong>.
        </p>

        <details className="mt-6 rounded-2xl border border-[#E5E7EB] p-4">
          <summary className="cursor-pointer text-[0.9375rem] font-bold text-[#1A1A1A]">Read the chef referral terms</summary>
          <ol className="mt-3 grid gap-3 text-sm leading-6 text-[#4A4A4A]">
            {CHEF_REFERRAL_TERMS.map((term) => (
              <li key={term.title} className="whitespace-pre-line">
                <strong className="text-[#1A1A1A]">{term.title}</strong> {term.body}
              </li>
            ))}
          </ol>
        </details>

        {key ? (
          <ChefInviteOpenApp code={code} token={signInviteAttribution(code, key)} />
        ) : (
          <p role="alert" className="mt-6 text-sm font-semibold text-[#C4200F]">
            Invites can&apos;t be opened right now. Try this link again later.
          </p>
        )}

        <p className="mt-6 text-sm leading-6 text-[#6B6B6B]">
          Sign up in the app after you open it: the invite counts only for a new Craves account. No app yet? Install
          Craves, then come back to this link and tap Open the Craves app.
        </p>
      </div>
    </main>
  );
}
