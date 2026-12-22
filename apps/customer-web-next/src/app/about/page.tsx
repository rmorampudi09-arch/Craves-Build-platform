import Link from "next/link";

import { PolicyList, PolicySection, PublicPolicyPage } from "@/features/legal/components/PublicPolicyPage";
import { dpiitRecognition, legalName, shareImage, siteUrl, startupPrograms } from "@/features/seo/lib/seo-craves";

const description =
  "Craves is a DPIIT-recognised homemade food marketplace in Hyderabad and Bangalore. How home chefs are verified, how chefs and riders are paid, and what Craves runs on.";

export const metadata = {
  title: "About Craves | DPIIT-recognised homemade food marketplace",
  description,
  alternates: { canonical: `${siteUrl}/about` },
  openGraph: { title: "About Craves", description, url: `${siteUrl}/about`, images: [shareImage] },
};

const link = "font-semibold text-[#F62E18] underline";

export default function AboutPage() {
  return (
    <PublicPolicyPage
      eyebrow="About Craves"
      title="Homemade food from verified home chefs."
      intro="Craves is a homemade food marketplace in Hyderabad and Bangalore. Every dish is cooked by a home chef in their own kitchen, ordered and paid for online, and delivered to the customer's door."
    >
      <PolicySection title="Recognition and startup programs">
        <PolicyList>
          <li>Craves is run by {legalName}.</li>
          <li>{dpiitRecognition}. DPIIT is the Department for Promotion of Industry and Internal Trade, Government of India.</li>
          <li>Craves is part of {startupPrograms.slice(0, -1).join(", ")} and {startupPrograms.at(-1)}.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="How Craves verifies home chefs">
        <PolicyList>
          <li>Every home chef applies with identity documents, and the Craves team reviews each application before approving it.</li>
          <li>Craves checks the chef&apos;s FSSAI registration, India&apos;s food safety registration, before any of their dishes go live.</li>
          <li>Customers see each chef&apos;s ratings and reviews before they order.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="How chefs and riders are paid">
        <PolicyList>
          <li>A home chef can withdraw the earnings from an order as soon as it is delivered. There is no waiting period.</li>
          <li>A delivery rider can withdraw the pay for a trip right after the delivery.</li>
          <li>Every order, earning and payout is shown in the chef app and the rider app.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="What Craves runs on">
        <PolicyList>
          <li>Hosting: Microsoft Azure, in India.</li>
          <li>Customer payments: Razorpay. Card and UPI details are entered on Razorpay&apos;s checkout, not on Craves.</li>
          <li>Payouts to home chefs and delivery riders: Cashfree Payouts.</li>
          <li>Addresses and maps: Ola Maps.</li>
        </PolicyList>
        <p>
          How accounts, data and payments are protected is on the <Link className={link} href="/security">Security</Link> page.
        </p>
      </PolicySection>

      <PolicySection title="Contact">
        <p>
          Customers and home chefs can reach Craves at{" "}
          <a className={link} href="mailto:support@craves.in">support@craves.in</a> or on the{" "}
          <Link className={link} href="/contact">Contact</Link> page. Home chefs can apply at{" "}
          <Link className={link} href="/chef/application">craves.in/chef/application</Link>; how selling on Craves works is on the{" "}
          <Link className={link} href="/sell-homemade-food">home chefs</Link> page.
        </p>
      </PolicySection>
    </PublicPolicyPage>
  );
}
