package in.craves.advanced.promotions;

import in.craves.advanced.platform.module.ModuleRuntime;
import in.craves.advanced.platform.security.InternalSecret;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;
import org.springframework.core.env.Environment;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * M24a: order-service confirms a reserved promotion once Finance has seen the net amount paid, and releases it when payment fails
 * or lapses or the order is cancelled before fulfilment. Those moments have no customer token, so the shared internal secret
 * authenticates the caller and {@code personId} must own the redemption. Answers like the module while it is switched off.
 */
@RestController
@RequestMapping("/internal/v1/promotions/redemptions/{redemptionId}")
public class PromotionsInternalController {
    public record InternalRedemptionConfirm(@NotNull UUID personId, @NotNull UUID orderId) { }

    public record InternalRedemptionRelease(@NotNull UUID personId, UUID orderId) { }

    /**
     * What order-service checks before keeping a reservation at checkout: who funds it and the per-person limit. paymentTerms (M28e):
     * the payments the offer is for, and chosenPayment what the customer said at reserve; both null when the offer takes any payment.
     * Order-service keeps an offer limited to ways to pay (methods) when the checkout's own method is one of them, refuses one that
     * also limits apps, networks or card numbers, and compares the method Razorpay really took after capture (a difference is
     * recorded and alerted, never undone). pincodePrefixes and deliveryPincode (M28a): the
     * areas the offer is for and the pincode given at reserve, both null when the offer is for everywhere; the caller must check the
     * order's own delivery pincode starts with one of the prefixes. discountKind says what the discount may never exceed: the delivery
     * fee for FREE_DELIVERY, the food for every other kind.
     */
    public record InternalRedemptionTerms(UUID id, UUID promotionId, long discountPaise, PromotionsDtos.RedemptionStatus status,
                                          PromotionsDtos.FundedBy fundedBy, int perPersonLimit, PromotionsDtos.PromotionPayment paymentTerms,
                                          PromotionsDtos.PromotionPaymentChoice chosenPayment, java.util.List<String> pincodePrefixes,
                                          String deliveryPincode, PromotionsDtos.DiscountKind discountKind) { }

    private final PromotionsService service;
    private final ModuleRuntime runtime;
    private final Environment environment;

    public PromotionsInternalController(PromotionsService service, ModuleRuntime runtime, Environment environment) {
        this.service = service;
        this.runtime = runtime;
        this.environment = environment;
    }

    @GetMapping("/checkout-terms")
    public ResponseEntity<InternalRedemptionTerms> checkoutPromotionRedemptionTerms(
            @RequestHeader(value = InternalSecret.HEADER, required = false) String secret, @PathVariable UUID redemptionId,
            @RequestParam UUID personId, @RequestParam(value = "checksPayment", defaultValue = "false") boolean checksPayment,
            @RequestParam(value = "checksPincode", defaultValue = "false") boolean checksPincode,
            @RequestParam(value = "deliveryFeePaise", required = false) Long deliveryFeePaise) {
        ready(secret);
        return reply(service.checkoutTerms(personId, redemptionId, checksPayment, checksPincode, deliveryFeePaise));
    }

    @PostMapping("/confirm")
    public ResponseEntity<PromotionsDtos.PromotionRedemption> confirmPaidPromotionRedemption(
            @RequestHeader(value = InternalSecret.HEADER, required = false) String secret, @PathVariable UUID redemptionId,
            @Valid @RequestBody InternalRedemptionConfirm request) {
        ready(secret);
        return reply(service.confirmPaid(request.personId(), redemptionId, request.orderId()));
    }

    @PostMapping("/release")
    public ResponseEntity<PromotionsDtos.PromotionRedemption> releaseOrderPromotionRedemption(
            @RequestHeader(value = InternalSecret.HEADER, required = false) String secret, @PathVariable UUID redemptionId,
            @Valid @RequestBody InternalRedemptionRelease request) {
        ready(secret);
        return reply(service.releaseForOrder(request.personId(), redemptionId, request.orderId()));
    }

    private void ready(String secret) {
        InternalSecret.require(environment, secret);
        runtime.ensureReady(runtime.moduleFor("/api/v1/advanced/promotions").orElseThrow());
    }

    private static <T> ResponseEntity<T> reply(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
