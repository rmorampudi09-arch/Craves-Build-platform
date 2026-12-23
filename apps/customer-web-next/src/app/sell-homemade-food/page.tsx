import Link from "next/link";

import { PolicyList, PolicySection, PublicPolicyPage } from "@/features/legal/components/PublicPolicyPage";
import { StructuredData } from "@/features/seo/components/StructuredData";
import { playStoreUrl, shareImage, siteUrl } from "@/features/seo/lib/seo-craves";

const url = `${siteUrl}/sell-homemade-food`;
const description =
  "Sell homemade food from your own kitchen in Hyderabad and Bangalore with Craves. Set your menu and prices; Craves handles orders, online payment, delivery and support. Withdraw your earnings to your bank as soon as an order is delivered.";

export const metadata = {
  title: "Sell homemade food from home in Hyderabad and Bangalore | Craves for home chefs",
  description,
  alternates: { canonical: url },
  openGraph: { title: "Sell homemade food from home with Craves", description, url, images: [shareImage] },
};

const link = "font-semibold text-[#F62E18] underline";

// The same questions and answers are shown on the page below; search engines read them from here.
const faq = [
  ["Who can sell food on Craves?", "Anyone who cooks at home in Hyderabad or Bangalore and is 18 or older. Craves is only for home kitchens, not restaurants or cloud kitchens."],
  ["Do I need an FSSAI registration to apply?", "No. You can apply and get approved without it. FSSAI registration, India's food safety registration, is needed before your dishes go live, and Craves checks it then."],
  ["Who delivers the food?", "Craves does. A delivery rider collects the order from your home and takes it to the customer. You do not arrange delivery."],
  ["When do I get paid?", "You can withdraw the earnings from an order to your bank account as soon as the order is delivered. If you do not ask, Craves settles your earnings automatically the next morning."],
  ["Who decides the menu and prices?", "You do. You choose your dishes, your prices and the hours you cook."],
  ["How do I apply?", "Fill in the application at craves.in/chef/application with your mobile number and an identity document. The Craves team reviews every application."],
] as const;

export default function SellHomemadeFoodPage() {
  return (
    <PublicPolicyPage
      eyebrow="For home chefs"
      title="Sell homemade food from your own kitchen."
      intro="Craves is a homemade food marketplace in Hyderabad and Bangalore. You cook at home and set your own menu and prices. Craves brings the customers, takes the payment online, sends a rider to collect the order and handles support."
    >
      <StructuredData
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: faq.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })),
        }}
      />
      <PolicySection title="What you do and what Craves does">
        <PolicyList>
          <li>You cook in your own kitchen, choose your dishes and prices, and set the hours you are open.</li>
          <li>Customers near you order and pay online on Craves.</li>
          <li>A Craves delivery rider collects the order from your home and delivers it.</li>
          <li>Craves answers customer questions and handles refunds.</li>
          <li>You can sell single dishes and weekly meal plans.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="How you are paid">
        <PolicyList>
          <li>You can withdraw the earnings from an order to your bank account as soon as it is delivered. There is no waiting period.</li>
          <li>If you do not ask for a withdrawal, your earnings are settled automatically the next morning.</li>
          <li>Every order, earning and payout is shown in your chef account.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="How to start">
        <PolicyList>
          <li>
            Apply at <Link className={link} href="/chef/application">craves.in/chef/application</Link> with your mobile number and an identity document.
          </li>
          <li>
            You can also apply and run your kitchen from the Craves app on{" "}
            <a className={link} href={playStoreUrl} target="_blank" rel="noopener">Google Play</a>.
          </li>
          <li>The Craves team reviews your application.</li>
          <li>Add your kitchen, your dishes and your bank account.</li>
          <li>Give your FSSAI registration number before your dishes go live. You do not need it to apply.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="Questions home chefs ask">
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
          Call +91 83673 66787 or write to <a className={link} href="mailto:support@craves.in">support@craves.in</a>. The chef pages are
          available in English, Telugu and Kannada. More about the company is on the{" "}
          <Link className={link} href="/about">About</Link> page.
        </p>
      </PolicySection>
    </PublicPolicyPage>
  );
}
