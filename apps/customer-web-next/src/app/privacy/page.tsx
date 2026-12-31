import Link from "next/link";
import { PolicyList, PolicySection, PublicPolicyPage } from "@/features/legal/components/PublicPolicyPage";

export const metadata = {
  title: "Privacy Policy | Craves",
  description: "What the Craves app and website collect, why, who receives it, how long it is kept and how to delete it.",
};

const linkClass = "font-semibold text-[#F62E18] underline";
const support = <a className={linkClass} href="mailto:support@craves.in">support@craves.in</a>;

export default function PrivacyPage() {
  return (
    <PublicPolicyPage
      eyebrow="Privacy policy"
      title="How Craves handles your information."
      intro="Effective 1 January 2027. This policy covers the Craves app and craves.in, for customers and home chefs. It says what Craves collects, why, who receives it, how long it is kept and how you can delete it."
    >
      <PolicySection title="Who runs Craves">
        <p>
          Craves is run by CRAVESX TECHNOLOGIES PRIVATE LIMITED (CIN U62011AP2026PTC128465), 8&#8209;34, Main Road, Chatrai, Krishna District, Andhra Pradesh 521214, India. In this policy, &quot;Craves&quot; means this company.
        </p>
      </PolicySection>

      <PolicySection title="Information you give Craves">
        <PolicyList>
          <li>Account: your name, phone number, email address if you add one, and whether you use Craves as a customer, a chef or both. If you set a password, Firebase Authentication (Google) stores it. Craves cannot read it.</li>
          <li>Delivery addresses you save, with their position on the map, and the address copied onto each order.</li>
          <li>Orders, carts, meal plans, payment and refund records, saved dishes, food preferences, notes to the chef, reviews and ratings.</li>
          <li>Support chats and support requests.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="Extra information from home chefs">
        <PolicyList>
          <li>Kitchen name, address and map position, kitchen and dish photos, menu and prices.</li>
          <li>Date of birth, FSSAI licence details, and photos of identity documents such as a PAN card, Aadhaar, driving licence, passport or voter ID.</li>
          <li>Bank account details for payouts, with earnings and payout records.</li>
        </PolicyList>
        <p>Craves uses these to check a chef before the kitchen opens, to pay chefs and to meet legal duties.</p>
      </PolicySection>

      <PolicySection title="Information from your phone">
        <PolicyList>
          <li>Location: only if you allow it, and only while you use the app. It is used to find kitchens near you and to fill in a delivery or kitchen address. You can type the address instead.</li>
          <li>Camera and photos: only when you take or choose a picture. The app does not look through your other photos, and it does not record sound.</li>
          <li>Notifications: a code for your phone, so that order updates can reach it.</li>
          <li>Error reports: when the app or website fails, the type of error and where it happened, kept in Craves&apos;s own systems.</li>
          <li>Technical records: time, IP address, app version and errors of requests to Craves, used to keep the service secure and working.</li>
          <li>Website storage: what your browser needs to keep you signed in and remember your cart and choices.</li>
        </PolicyList>
        <p>Craves shows no third-party ads and does not track you across other companies&apos; apps or websites.</p>
      </PolicySection>

      <PolicySection title="How Craves uses information">
        <p>
          To run your account, show kitchens near you, suggest dishes from what you saved and ordered, take and deliver orders, run meal plans, process payments and refunds, pay chefs, answer support requests, send messages about your account and orders, improve the service, prevent fraud and meet legal and tax duties. Craves does not sell your information.
        </p>
      </PolicySection>

      <PolicySection title="Payments">
        <p>
          Customers pay through Razorpay, in the app and on the website. Card, UPI and bank details entered at payment go to Razorpay. Craves does not receive your full card number, CVV or UPI PIN. Craves keeps payment and refund references, amounts and statuses. Chefs are paid through Cashfree, which receives the chef&apos;s name, contact details and bank details.
        </p>
      </PolicySection>

      <PolicySection title="AI features">
        <PolicyList>
          <li>The support chat is answered by an AI assistant from Anthropic (Claude). It receives your messages and, when needed to answer you, details of your own orders and support requests. Long numbers that could be a card number are hidden first. Please never share OTPs, card numbers or passwords.</li>
          <li>Calls to the Craves support line may be answered by an AI voice assistant that runs on Microsoft Azure. It can see the caller&apos;s first name and recent orders. Craves does not record the call.</li>
          <li>When you ask for dishes in your own words, your message goes to an AI service on Microsoft Azure to find matches.</li>
          <li>When a chef chooses to fill in a form or menu from a photo, an AI service on Microsoft Azure reads that photo. The chef checks the result before it is saved.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="Who receives your information">
        <PolicyList>
          <li>The chef and the delivery partner of your order get what they need to prepare and deliver it.</li>
          <li>Other users see a chef&apos;s kitchen name, photos, menu and ratings, and the reviews you post.</li>
          <li>If you join a group order or a company meal benefit, the people in that order see your display name and items, and the company sees your display name and how many meals it paid for.</li>
          <li>Google: Firebase for sign-in and for notifications in the Craves app. MSG91 for sign-in codes by SMS. Exotel for calls to the support line.</li>
          <li>Razorpay and Cashfree for payments, refunds, bank checks and chef payouts.</li>
          <li>Ola Maps for maps and address search. Delivery companies such as Borzo and Pidge, when they deliver your order.</li>
          <li>Microsoft Azure for hosting, storage, email and the AI features named above. Anthropic for the support chat.</li>
          <li>Authorities, when the law requires it.</li>
        </PolicyList>
        <p>These companies may use the information only to do their work for Craves or to meet their own legal duties. Some of them may process it outside India.</p>
      </PolicySection>

      <PolicySection title="Security and access">
        <PolicyList>
          <li>Protected business APIs require Craves authentication and resource-ownership checks.</li>
          <li>Provider credentials and internal service secrets are not placed in public web or mobile code.</li>
          <li>Financial and operational events are retained with audit and reconciliation controls appropriate to their purpose.</li>
          <li>Craves masks secrets and sensitive personal data from application telemetry wherever it is not required.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="How long Craves keeps it, and deleting your account">
        <p>
          You can ask Craves to delete your account in the app or at craves.in/account/delete. Customer accounts are deleted 30 days after you ask; chef accounts after Craves reviews the request. Some records are kept for 8 years because Indian tax law requires it.{" "}
          <Link className={linkClass} href="/account-deletion">Read more about account deletion</Link>.
        </p>
      </PolicySection>

      <PolicySection title="Your choices">
        <PolicyList>
          <li>See and change your profile and addresses in the app.</li>
          <li>Turn off location, camera, photos or notifications in your phone settings.</li>
          <li>Ask for a copy of your information, a correction or a deletion by writing to {support}.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="Age">
        <p>Craves is for people aged 18 and over. Craves does not knowingly collect information from children.</p>
      </PolicySection>

      <PolicySection title="Changes to this policy">
        <p>When this policy changes, Craves updates this page and its effective date.</p>
      </PolicySection>

      <PolicySection title="Questions or requests">
        <p>
          For privacy or account questions, contact {support}.
          Craves may need to retain certain transaction, refund, security, or audit records where required for legitimate operational, accounting, dispute, or legal purposes.
        </p>
        <p>
          Delivery partners who use the Craves Riders app have their own notice:{" "}
          <Link className={linkClass} href="/delivery-partners/privacy/en">Delivery partner privacy notice</Link>.
        </p>
      </PolicySection>
    </PublicPolicyPage>
  );
}
