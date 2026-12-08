import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PolicyList, PolicySection, PublicPolicyPage } from "@/features/legal/components/PublicPolicyPage";

export const metadata = {
  title: "Delivery partner privacy notice | Craves",
  description: "What the Craves Riders app collects from delivery partners, why, who sees it, how long it is kept, and how to ask for a copy or for deletion.",
};

const linkClass = "font-semibold text-[#F62E18] underline";
const support = <a className={linkClass} href="mailto:support@craves.in">support@craves.in</a>;

export function generateStaticParams() {
  return [{ lang: "en" }];
}

export default async function DeliveryPartnerPrivacyPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  // The fleet backend puts en, te or hi in the notice link (CRAVES_FLEET_PRIVACY_NOTICE_URL); only English is written.
  if (lang === "te" || lang === "hi") redirect("/delivery-partners/privacy/en");
  if (lang !== "en") notFound();
  return (
    <PublicPolicyPage
      eyebrow="Delivery partner privacy notice"
      title="How Craves handles a delivery partner's information."
      intro="Last updated 29 November 2026. This notice is for delivery partners who use the Craves Riders app. It says what the app and Craves collect, why, who sees it, how long it is kept, and how to ask for a copy or for deletion. The app is for people aged 18 or older."
    >
      <PolicySection title="What Craves collects, and why">
        <PolicyList>
          <li>Your mobile number: to sign you in, to hold your account, and so Craves operations can call you.</li>
          <li>The sign-in code sent by SMS: the app reads only the one sign-in message you allow, or you can type the code. It is used once to sign you in.</li>
          <li>Your name as on your PAN, your vehicle type, model and number plate, your app language, and your confirmation that you are 18 or older: for your application, document checks and payouts in your name.</li>
          <li>Photos of your driving licence, vehicle RC, vehicle insurance, PUC certificate, PAN card and bank proof, and a selfie when you join: so a person at Craves can check who you are and that your vehicle may be used. The app does not ask for Aadhaar.</li>
          <li>Your payout account: a UPI ID, or a bank account number and IFSC, with the account holder&apos;s name: to pay you.</li>
          <li>A selfie each time you go online: the face check runs on your phone and only the photo is sent, so Craves operations can check that the right person is riding.</li>
          <li>Your precise location, only while you are online: from the moment you tap Go online until you go offline, every few seconds. It is used to offer you orders near you, follow a trip, work out pay by distance, and for safety. The app does not follow your location when you are offline and never asks for background location.</li>
          <li>Your location when you press SOS, with the trip you are on: so Craves operations can help you.</li>
          <li>A delivery photo, only when a customer does not answer: as proof of the delivery.</li>
          <li>A home spot, only if you save one where the app offers it: when you tap save in Profile, also while offline, the app reads your position once and sends it rounded to about a kilometre, to offer you orders on your way home.</li>
          <li>Your phone: an ID that Android gives this app on your phone, the notification token, the app version and the phone model: to keep one phone per delivery partner and to send you order offers.</li>
          <li>Phone health while you are online, about once a minute: battery level, charging, power saver, whether offers can ring, why the app last closed, how many trip steps are waiting to be sent, and when each offer rang: to find phones that miss offers.</li>
          <li>Your trips, the offers you were sent and why each came to you, trip steps, earnings, withdrawals and payouts: to pay you, settle disputes and keep tax records.</li>
          <li>Problems you report from the app, with the trip or payout they are about: to fix them.</li>
          <li>Which versions of the terms and of this notice you accepted, and when.</li>
        </PolicyList>
        <p>The app shows no ads, and Craves has put no advertising, analytics or crash-reporting tool in it.</p>
      </PolicySection>

      <PolicySection title="Who sees your information">
        <PolicyList>
          <li>The customer and the chef of an order you deliver see your first name and the first letter of your last name, and your phone number so they can call you about the order. From pickup until the delivery ends, the customer also sees your live position on the order tracking map.</li>
          <li>Craves staff who check documents and selfies, run deliveries, pay delivery partners, answer support and handle safety see what they need for that work.</li>
          <li>MSG91 sends the sign-in SMS, so it receives your mobile number.</li>
          <li>Google: Firebase is part of signing in and delivers order offers to your phone (Firebase Cloud Messaging). When you tap directions, the place opens in Google Maps.</li>
          <li>Ola Maps supplies the map shown with an order offer.</li>
          <li>The bank Craves pays through receives your name, payout account and amount in the payout file.</li>
          <li>Microsoft Azure hosts the Craves servers and the files you upload.</li>
          <li>The app is built with the same payment library (Razorpay) as the Craves ordering app. Delivery partners never pay through it; it may send basic device and network details to Razorpay when the app starts.</li>
          <li>Craves may share information when the law requires it.</li>
        </PolicyList>
        <p>Craves does not sell your information.</p>
      </PolicySection>

      <PolicySection title="How long Craves keeps it">
        <PolicyList>
          <li>Your latest position: while you are online or on a trip, then removed 15 minutes after the last position your phone sent.</li>
          <li>The path of each trip: 90 days.</li>
          <li>Phone health: 90 days.</li>
          <li>Your home spot: until you delete it in the app, or 90 days after you last saved or used it.</li>
          <li>Everything else, including your application, documents, selfies, delivery photos, payout account, trips, pay and support reports: for as long as needed to run your delivery-partner account, pay you, settle disputes, and keep the payout, tax and legal records Craves must keep.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="Your choices">
        <PolicyList>
          <li>A copy of your data: in the app, open Profile and choose Share a copy of my data, or write to {support}.</li>
          <li>Corrections: upload a new document photo from Profile when the app offers it, or write to {support}. To change your payout account, visit the Craves office with your ID.</li>
          <li>Location: going offline stops it. You can delete a saved home spot in Profile at any time.</li>
          <li>The SMS code: you can type it instead of letting the app read it.</li>
          <li>Complaints or questions about your information: write to {support}.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="Deleting your account">
        <p>
          You can ask Craves to delete your account from the app (Profile, then Your data, then Delete my account; before app 1.4.4, Profile, then Delete my account) or on this website. Craves reviews the request and settles any pending payout before deleting, and keeps the records it must keep.{" "}
          <Link className={linkClass} href="/account-deletion">Read how account deletion works for delivery partners</Link>.
        </p>
      </PolicySection>

      <PolicySection title="Changes to this notice">
        <p>When this notice changes, Craves will tell you in the app or by message.</p>
      </PolicySection>

      <PolicySection title="Questions or requests">
        <p>Write to {support}.</p>
        <p>
          Not happy with an answer? Write to the grievance officer. They must reply within 30 days, and the Telangana welfare board portal is the step after that. The officer&apos;s contact is in the app: open Help, then Write to the grievance officer.
        </p>
      </PolicySection>
    </PublicPolicyPage>
  );
}
