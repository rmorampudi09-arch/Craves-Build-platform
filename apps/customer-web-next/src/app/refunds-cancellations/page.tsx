import { PolicyList, PolicySection, PublicPolicyPage } from "@/features/legal/components/PublicPolicyPage";

export const metadata = {
  title: "Refunds & Cancellations | Craves",
  description: "Craves refund and cancellation policy for paid home-chef orders.",
};

export default function RefundsCancellationsPage() {
  return (
    <PublicPolicyPage
      eyebrow="Refunds & cancellations"
      title="Fair refunds when a chef cannot fulfil your paid order."
      intro="This policy describes the Craves order-refund rules for orders you cancel, orders a chef declines or does not answer, changes you and the chef agree to, and problems with a delivered order. Refund processing is tied to verified payment and order state, not a browser callback."
    >
      <PolicySection title="Chef acceptance window">
        <PolicyList>
          <li>The chef response window starts only after Craves has verified successful payment.</li>
          <li>An eligible chef-specific order enters the chef acceptance stage for up to 30 minutes.</li>
          <li>If the chef explicitly declines during that window, the affected chef-specific order is rejected and a refund is requested.</li>
          <li>If the chef does not accept within 30 minutes, the affected chef-specific order times out and a refund is requested.</li>
          <li>Craves does not create delivery booking for a chef-specific order that was declined or timed out before acceptance.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="If you cancel">
        <PolicyList>
          <li>You can cancel a paid order yourself until the chef accepts it. The app shows the button while this is possible.</li>
          <li>Craves then requests a refund for the full amount charged to that chef-specific order.</li>
          <li>Once the chef has accepted, the food is being prepared and the order can no longer be cancelled in the app.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="If the order is changed">
        <p>
          You and the chef can agree to take something off a paid order. Craves requests a refund for the price of what was taken off and the GST on it. The rest of the order continues.
        </p>
      </PolicySection>

      <PolicySection title="If something was wrong with a delivered order">
        <PolicyList>
          <li>Report the problem from the order in the app within 3 days of delivery, for example a missing item, a wrong item or a quality problem.</li>
          <li>The chef can add their side, and Craves decides. A refund can be for part of the order or for all of it.</li>
          <li>You see the decision and the refund on the order in the app.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="Refund amount">
        <p>
          For a chef-specific order that you cancelled, or that the chef declined or did not accept in time, Craves requests a refund for the full amount charged to that affected chef-specific order. The refund uses the stored order total; the refund process does not recalculate new fees or apply a new deduction. If a coupon or your company paid a part of the order, the refund is for what you paid.
        </p>
      </PolicySection>

      <PolicySection title="Multi-chef checkouts">
        <PolicyList>
          <li>If one chef-specific order fails while another chef-specific order is accepted, only the failed chef-specific order is refunded.</li>
          <li>An accepted chef-specific order continues normally and is not cancelled merely because another chef in the same checkout could not fulfil.</li>
          <li>If every chef-specific order in the checkout fails, the combined refunds equal the complete paid checkout amount.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="No automatic replacement chef">
        <p>
          Craves does not automatically transfer a rejected or timed-out order to a different chef. Different chefs may have different dishes, prices, preparation times, ingredients, packaging, and pickup locations. You may place a new order after the affected order is refunded.
        </p>
      </PolicySection>

      <PolicySection title="How the refund is processed">
        <PolicyList>
          <li>Craves sends eligible refunds to Razorpay using the standard refund flow and a duplicate-safe refund reference.</li>
          <li>Craves prevents cumulative refunds from exceeding the captured payment amount.</li>
          <li>The final credit timing depends on Razorpay, the payment method, and the customer’s bank or issuer. Craves tracks provider status instead of treating a request as completed before confirmation.</li>
          <li>If the provider reports a refund failure, the refund remains an operational exception for retry or review rather than being silently marked complete.</li>
        </PolicyList>
      </PolicySection>

      <PolicySection title="Other cancellation or refund questions">
        <p>
          For a situation not described above, contact{" "}
          <a className="font-semibold text-[#F62E18] underline" href="mailto:support@craves.in">
            support@craves.in
          </a>{" "}
          with your order reference. This page does not promise an automatic refund for a scenario that is not listed as eligible above.
        </p>
      </PolicySection>
    </PublicPolicyPage>
  );
}
