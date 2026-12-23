import { PolicySection, PublicPolicyPage } from "@/features/legal/components/PublicPolicyPage";
import { ContextualBackBoundary } from "@/shared/components/navigation/ContextualBackBoundary";
import { CRAVES_SUPPORT_LINE, CRAVES_SUPPORT_LINE_LABEL, CRAVES_VOICE_LINES } from "@/shared/lib/support-phone";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Contact Us | Craves",
  description: "Contact Craves for customer support, order help, and business enquiries.",
};

const SUPPORT_PHONE = "8367366787";

function registeredBusinessName(): string | null {
  const value = process.env.CRAVES_REGISTERED_BUSINESS_NAME?.trim() ?? "";
  return value.length >= 2 ? value : null;
}

export default function ContactPage() {
  const supportPhone = SUPPORT_PHONE;
  const businessName = registeredBusinessName();

  return (
    <ContextualBackBoundary destination="/contact" fallback="/home">
    <PublicPolicyPage
      eyebrow="Contact us"
      title="We’re here to help."
      intro="Craves is a Hyderabad-based homemade food marketplace. Use the details below for order support, account help, payment/refund questions, or business enquiries."
    >
      <PolicySection title="Customer support">
        <p>
          For order, payment, refund, account, chef-order, or delivery help, email{" "}
          <a className="font-semibold text-[#F62E18] underline" href="mailto:support@craves.in">
            support@craves.in
          </a>.
        </p>
        {supportPhone ? (
          <p>
            Support phone:{" "}
            <a
              className="font-semibold text-[#F62E18] underline"
              href={`tel:${supportPhone.replace(/[^+\d]/g, "")}`}
            >
              {supportPhone}
            </a>
          </p>
        ) : (
          <p>Email our support team for help with your Craves account or order.</p>
        )}
        <p>
          Support line (any time, in English, Telugu, Hindi or Kannada):{" "}
          <a
            className="font-semibold text-[#F62E18] underline"
            href={`tel:${CRAVES_SUPPORT_LINE}`}
          >
            {CRAVES_SUPPORT_LINE_LABEL}
          </a>
        </p>
        <p>More support lines, answered at any time in the same four languages:</p>
        <ul>
          {CRAVES_VOICE_LINES.map((line) => (
            <li key={line.phone}>
              {line.who}:{" "}
              <a className="font-semibold text-[#F62E18] underline" href={`tel:${line.phone}`}>
                {line.label}
              </a>
            </li>
          ))}
        </ul>
        <p>Please include your Craves order reference when one is available. Never send a card number, CVV, UPI PIN, OTP, password, or API secret by email.</p>
      </PolicySection>

      <PolicySection title="Business and partnerships">
        <p>
          For partnerships, media, home-chef programmes, or business enquiries, email{" "}
          <a className="font-semibold text-[#F62E18] underline" href="mailto:contact@craves.in">
            contact@craves.in
          </a>.
        </p>
        {businessName ? (
          <p>Marketplace brand: <strong>{businessName}</strong></p>
        ) : (
          <p>Craves connects customers with home chefs in Hyderabad.</p>
        )}
      </PolicySection>

      <PolicySection title="Location">
        <p>Craves · Hyderabad, Telangana, India.</p>
      </PolicySection>
    </PublicPolicyPage>
    </ContextualBackBoundary>
  );
}
