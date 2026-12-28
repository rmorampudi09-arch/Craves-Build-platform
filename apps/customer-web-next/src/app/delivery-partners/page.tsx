import Link from "next/link";

import { PolicyList, PolicySection, PublicPolicyPage } from "@/features/legal/components/PublicPolicyPage";
import { StructuredData } from "@/features/seo/components/StructuredData";
import { shareImage, siteUrl } from "@/features/seo/lib/seo-craves";

const url = `${siteUrl}/delivery-partners`;
const description =
  "Deliver home-cooked food for Craves in Hyderabad. ₹40 for every delivery up to 3 km, then ₹7 a km. Pay is shown before you accept. Withdraw to your bank up to 3 times a day. Joining is free.";

export const metadata = {
  title: "Delivery rider jobs in Hyderabad | Deliver with Craves",
  description,
  alternates: { canonical: url },
  openGraph: { title: "Deliver with Craves in Hyderabad", description, url, images: [shareImage] },
};

// Absolute on purpose: /rider answers with the app file itself (src/proxy.ts), so it must be a plain link, never next/link.
const riderApp = `${siteUrl}/rider`;
const link = "font-semibold text-[#F62E18] underline";

// Pay and payout facts are the rate card in force (integration V213) and the rider app's own wording
// (apps/mobile/src/features/rider/strings/en.ts). Change them here when a new rate card is published.
// The same questions and answers are shown on the page below; search engines read them from here.
const faq = [
  ["How much does Craves pay for a delivery?", "₹40 for every delivery up to 3 km from the kitchen, then ₹7 for each km after that. The ride to the kitchen is included in the ₹40. Waiting at the kitchen is free for 10 minutes, then pays ₹2 a minute."],
  ["When do I get paid?", "After a delivery the pay is in your wallet in the app. You can withdraw it to your bank account up to 3 times a day, from ₹50, free of charge. It usually reaches your bank in a few minutes. Whatever you have not withdrawn is paid to your bank every Monday by 3 pm."],
  ["Is there a joining fee or deposit?", "No. Joining is free. There is no fee, no deposit and no kit cost. Do not pay anyone who asks."],
  ["What do I need to join?", "An Android phone, a petrol or electric bike or scooter, and photos of your driving licence, vehicle insurance, PAN card and bank proof. You must be 18 or older."],
  ["Can I say no to an order?", "Yes. Every order shows the pay before you accept, and you can decline it."],
  ["Where does Craves deliver?", "In Hyderabad. You collect home-cooked food from a home chef's kitchen and deliver it to a customer nearby."],
  ["How do I join?", "Download the Craves Riders app from craves.in/rider, sign in with your mobile number and send your documents from the app. A person at Craves checks them, usually within a day."],
] as const;

export default function DeliveryPartnersPage() {
  return (
    <PublicPolicyPage
      eyebrow="For delivery riders"
      title="Deliver with Craves in Hyderabad."
      intro="Craves is a homemade food marketplace. Riders collect orders from home chefs' kitchens and deliver them to customers nearby. You are paid for every delivery, you see the pay before you accept, and joining is free."
    >
      <StructuredData
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: faq.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })),
        }}
      />
      <PolicySection title="Get the Craves Riders app">
        <p>
          <a className="inline-block rounded-full bg-[#F62E18] px-6 py-3 font-semibold text-white" href={riderApp}>
            Download the Craves Riders app
          </a>
        </p>
        <p>
          The app is for Android phones. It downloads from craves.in, and your phone asks you to allow the install. It is a different app
          from the Craves app for ordering food.
        </p>
      </PolicySection>

      <PolicySection title="What you earn">
        <PolicyList>
          <li>₹40 for every delivery up to 3 km from the kitchen.</li>
          <li>₹7 for each km after the first 3 km.</li>
          <li>The ride to the kitchen is included in the ₹40.</li>
          <li>Waiting at the kitchen: 10 minutes free, then ₹2 a minute.</li>
          <li>An order cancelled when you are at the kitchen still pays ₹20.</li>
          <li>Every order shows its pay before you accept. You get at least that amount, plus any tip.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="How you are paid">
        <PolicyList>
          <li>The pay for a delivery is in your wallet in the app after the delivery.</li>
          <li>You can withdraw to your bank account up to 3 times a day, from ₹50. Withdrawals are free.</li>
          <li>A withdrawal usually reaches your bank in a few minutes.</li>
          <li>Whatever you have not withdrawn is paid to your bank every Monday by 3 pm.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="What you need">
        <PolicyList>
          <li>An Android phone.</li>
          <li>A petrol or electric bike or scooter.</li>
          <li>Driving licence, vehicle insurance, PAN card and bank proof. The vehicle RC is optional.</li>
          <li>You must be 18 or older.</li>
          <li>Joining is free: no fee, no deposit and no kit cost. Do not pay anyone who asks.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="How to join">
        <PolicyList>
          <li>
            Download the app from <a className={link} href={riderApp}>craves.in/rider</a>.
          </li>
          <li>Sign in with your mobile number and the code sent by SMS.</li>
          <li>Send photos of your documents and a selfie from the app.</li>
          <li>A person at Craves checks them, usually within a day.</li>
          <li>Add your bank account, go online and accept orders.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="Questions riders ask">
        <dl className="space-y-4">
          {faq.map(([question, answer]) => (
            <div key={question}>
              <dt className="font-semibold text-[#2B1A12]">{question}</dt>
              <dd>{answer}</dd>
            </div>
          ))}
        </dl>
      </PolicySection>

      <PolicySection title="Talk to us">
        <p>
          Call +91 83673 66787 or write to <a className={link} href="mailto:support@craves.in">support@craves.in</a>. How Craves uses a
          rider&apos;s data is in the <Link className={link} href="/delivery-partners/privacy/en">delivery partner privacy notice</Link>. More
          about the company is on the <Link className={link} href="/about">About</Link> page.
        </p>
      </PolicySection>
    </PublicPolicyPage>
  );
}
