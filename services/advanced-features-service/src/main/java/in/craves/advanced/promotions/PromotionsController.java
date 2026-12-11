package in.craves.advanced.promotions;

import in.craves.advanced.platform.clients.OrderGateway;
import in.craves.advanced.platform.data.Idempotency;
import in.craves.advanced.platform.security.CurrentUser;
import in.craves.advanced.promotions.PromotionsDtos.PromotionCartRequest;
import in.craves.advanced.promotions.PromotionsDtos.PromotionOffer;
import in.craves.advanced.promotions.PromotionsDtos.PromotionQuote;
import in.craves.advanced.promotions.PromotionsDtos.PromotionRedemption;
import in.craves.advanced.promotions.PromotionsDtos.PromotionRedemptionConfirm;
import jakarta.validation.Valid;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import in.craves.advanced.platform.web.ApiProblem;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Public offers, and the signed-in person's quotes and redemptions (reserve at checkout, confirm with the order, or release). */
@RestController
@RequestMapping("/api/v1/advanced/promotions")
public class PromotionsController {
    private final PromotionsService service;
    private final Idempotency idempotency;
    private final OrderGateway orders;
    private final boolean checkoutHoldsRedemptions;

    public PromotionsController(PromotionsService service, Idempotency idempotency, OrderGateway orders,
                                @Value("${CRAVES_ADVANCED_CHECKOUT_PROMOTIONS_ENABLED:false}") boolean checkoutHoldsRedemptions) {
        this.service = service;
        this.idempotency = idempotency;
        this.orders = orders;
        this.checkoutHoldsRedemptions = checkoutHoldsRedemptions;
    }

    /** kitchenId: only offers valid at that kitchen (all-kitchen offers included); every listed live offer when omitted. */
    @GetMapping("/offers")
    public ResponseEntity<List<PromotionOffer>> promotionOffers(@RequestParam(value = "kitchenId", required = false) UUID kitchenId) {
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofMinutes(1)).cachePublic()).body(service.offers(kitchenId));
    }

    @PostMapping("/quote")
    public ResponseEntity<PromotionQuote> quotePromotion(@Valid @RequestBody PromotionCartRequest request) {
        return ok(service.quote(CurrentUser.id(), CurrentUser.bearerToken(), request));
    }

    /** M28c: every offer this person could see for this cart, with what each saves, what unlocks it, or why it is locked. */
    @PostMapping("/cart-offers")
    public ResponseEntity<PromotionsDtos.CartOffers> promotionCartOffers(@Valid @RequestBody PromotionCartRequest request) {
        return ok(service.cartOffers(CurrentUser.id(), CurrentUser.bearerToken(), request));
    }

    @PostMapping("/redemptions")
    public ResponseEntity<PromotionRedemption> reservePromotion(@Valid @RequestBody PromotionCartRequest request,
                                                                @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        UUID person = CurrentUser.id();
        String token = CurrentUser.bearerToken();
        var outcome = idempotency.run("promotions.reserve", person, key, request, PromotionRedemption.class, () -> service.reserve(person, token, request));
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                .header("Idempotent-Replayed", String.valueOf(outcome.replayed())).body(outcome.body());
    }

    @PostMapping("/redemptions/{redemptionId}/confirm")
    public ResponseEntity<PromotionRedemption> confirmPromotionRedemption(@PathVariable UUID redemptionId,
                                                                          @Valid @RequestBody PromotionRedemptionConfirm request) {
        // M24a: once checkout applies offers, order-service confirms them after payment; a customer could otherwise bind one to another order.
        if (checkoutHoldsRedemptions) throw ApiProblem.conflict("PROMO_CONFIRMED_BY_CHECKOUT", "Offers are confirmed by checkout after payment");
        UUID person = CurrentUser.id();
        // Without this the offer's budget would be spent on an order that never existed or is someone else's.
        orders.customerOrder(CurrentUser.bearerToken(), request.orderId()).filter(order -> person.equals(order.customerId()))
                .orElseThrow(() -> ApiProblem.notFound("ORDER_NOT_FOUND", "No such order"));
        return ok(service.confirm(person, redemptionId, request.orderId()));
    }

    @DeleteMapping("/redemptions/{redemptionId}")
    public ResponseEntity<Void> releasePromotionRedemption(@PathVariable UUID redemptionId) {
        service.release(CurrentUser.id(), redemptionId);
        return ResponseEntity.noContent().build();
    }

    static <T> ResponseEntity<T> ok(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
