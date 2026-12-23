package in.craves.advanced.promotions;

import in.craves.advanced.platform.clients.CatalogGateway;
import in.craves.advanced.platform.clients.CatalogGateway.MenuItem;
import in.craves.advanced.platform.clients.OrderGateway;
import in.craves.advanced.platform.data.Audit;
import in.craves.advanced.platform.data.Cursor;
import in.craves.advanced.platform.data.PersonalDataContributor;
import in.craves.advanced.platform.web.ApiProblem;
import in.craves.advanced.promotions.PromotionsDtos.AdminPromotion;
import in.craves.advanced.promotions.PromotionsDtos.NewPromotion;
import in.craves.advanced.promotions.PromotionsDtos.PromotionCartItem;
import in.craves.advanced.promotions.PromotionsDtos.PromotionCartRequest;
import in.craves.advanced.promotions.PromotionsDtos.Audience;
import in.craves.advanced.promotions.PromotionsDtos.PromotionChange;
import in.craves.advanced.promotions.PromotionsDtos.PromotionCodeBatch;
import in.craves.advanced.promotions.PromotionsDtos.PromotionPeopleChange;
import in.craves.advanced.promotions.PromotionsDtos.PromotionPeoplePage;
import in.craves.advanced.promotions.PromotionsDtos.PromotionPerson;
import in.craves.advanced.promotions.PromotionsDtos.PromotionUniqueCode;
import in.craves.advanced.promotions.PromotionsDtos.PromotionUniqueCodePage;
import in.craves.advanced.promotions.PromotionsDtos.PromotionOffer;
import in.craves.advanced.promotions.PromotionsDtos.PromotionQuote;
import in.craves.advanced.promotions.PromotionsDtos.PromotionRedemption;
import in.craves.advanced.promotions.PromotionsDtos.PromotionRedemptionPage;
import in.craves.advanced.promotions.PromotionsDtos.PromotionStatus;
import in.craves.advanced.promotions.PromotionsDtos.RedemptionStatus;
import in.craves.advanced.promotions.PromotionsRepository.Committed;
import in.craves.advanced.promotions.PromotionsRepository.Promotion;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PromotionsService implements PersonalDataContributor {
    static final UUID ERASED = new UUID(0, 0);
    /** Reservations keep counting this long after they expire, so replicas whose clocks differ slightly never overspend a budget. */
    static final Duration EXPIRY_GRACE = Duration.ofSeconds(30);
    /** Single-use codes: no 0/O or 1/I, so a code read off a poster or a reel is typed right. */
    static final String CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    static final int MAX_CODES_PER_PROMOTION = 100_000;
    /** Order history pages read for a NEW_CUSTOMERS check; someone with more than this many orders is not new. */
    static final int EARLIER_ORDER_PAGES = 5;
    private static final SecureRandom RANDOM = new SecureRandom();
    private final OrderGateway orders;
    private final PromotionsRepository repository;
    private final CatalogGateway catalog;
    private final Audit audit;
    private final Clock clock;
    private final Duration reservationTtl;

    /** One dish in the cart at its live Catalog price. */
    record Line(UUID kitchenId, long unitPaise, int quantity) { }

    /**
     * The cart at live Catalog prices, per dish (a dish Catalog names no kitchen for counts only towards all-kitchen promotions),
     * with the delivery fee the caller sent (M28d free delivery; null when not sent).
     */
    record Cart(Map<UUID, Line> lines, long subtotal, Long deliveryFeePaise) {
        /** The part of the cart from the promotion's kitchens and, when it names dishes (M28d), from those dishes only. */
        PromotionRules.Basket basket(NewPromotion terms) {
            List<UUID> dishes = PromotionRules.dishes(terms.dishes()).menuItemIds();
            long eligible = 0;
            List<Long> units = new java.util.ArrayList<>();
            for (Map.Entry<UUID, Line> entry : lines.entrySet()) {
                Line line = entry.getValue();
                if (!terms.kitchenIds().isEmpty() && !terms.kitchenIds().contains(line.kitchenId())) continue;
                if (!dishes.isEmpty() && !dishes.contains(entry.getKey())) continue;
                eligible = Math.addExact(eligible, Math.multiplyExact(line.unitPaise(), (long) line.quantity()));
                for (int i = 0; i < line.quantity(); i++) units.add(line.unitPaise());
            }
            return new PromotionRules.Basket(eligible, units, deliveryFeePaise);
        }

        long eligible(NewPromotion terms) {
            return basket(terms).eligible();
        }

        long discount(NewPromotion terms) {
            return PromotionRules.discount(terms, basket(terms));
        }
    }

    private record Choice(Promotion promotion, long eligible, long discount) { }

    /** A typed code: the promotion, and the single-use code when that is what was typed. */
    private record Coded(Promotion promotion, String uniqueCode) { }

    /** The person asking: their id, their token (for Order service reads), and the delivery pincode the cart goes to. */
    record Asker(UUID person, String bearerToken, String deliveryPincode, PromotionsDtos.PromotionPaymentChoice payment) { }

    public PromotionsService(PromotionsRepository repository, CatalogGateway catalog, OrderGateway orders, Audit audit, Clock clock,
                             @Value("${CRAVES_ADV_PROMO_RESERVATION_MINUTES:10}") String reservationMinutes) {
        this.repository = repository;
        this.orders = orders;
        this.catalog = catalog;
        this.audit = audit;
        this.clock = clock;
        this.reservationTtl = Duration.ofMinutes(PromotionRules.reservationMinutes(reservationMinutes));
    }

    /** Listed offers live right now with budget left, for one kitchen (with the all-kitchen ones) or for every kitchen. */
    @Transactional(readOnly = true)
    public List<PromotionOffer> offers(UUID kitchenId) {
        Instant now = clock.instant();
        List<Promotion> live = repository.live(now).stream().filter(p -> p.terms().listed())
                .filter(p -> p.terms().eligibility().audience() != Audience.LISTED_PEOPLE && !p.terms().eligibility().singleUseCodes())
                .filter(p -> kitchenId == null || p.terms().kitchenIds().isEmpty() || p.terms().kitchenIds().contains(kitchenId)).toList();
        Map<UUID, Committed> used = repository.committed(ids(live), counted(now));
        return live.stream().filter(p -> hasRoom(p.terms(), used.getOrDefault(p.id(), Committed.NONE))).map(PromotionsService::offer).toList();
    }

    /** The discount this cart gets: with the code, or else the best offer that applies by itself. Stores nothing. */
    @Transactional(readOnly = true)
    public PromotionQuote quote(UUID person, String bearerToken, PromotionCartRequest request) {
        Asker asker = new Asker(person, bearerToken, request.deliveryPincode(), request.payment());
        Cart cart = price(request.items(), request.deliveryFeePaise());
        Instant now = clock.instant();
        String code = PromotionRules.code(request.code());
        if (code != null) {
            Coded coded = byCode(code);
            long discount = check(coded, asker, earlierOrder(asker), cart, now);
            return new PromotionQuote(cart.subtotal(), cart.eligible(coded.promotion().terms()), discount, offer(coded.promotion()));
        }
        return best(asker, earlierOrder(asker), cart, now).map(choice -> new PromotionQuote(cart.subtotal(), choice.eligible(), choice.discount(), offer(choice.promotion())))
                .orElse(new PromotionQuote(cart.subtotal(), 0, 0, null));
    }

    /**
     * M28c: the offers this person can see for this cart: listed live offers (personal ones when they are on the list) and the typed
     * code's offer. Single-use promotions appear only through their typed code. Stores nothing; Order service is asked at most once.
     */
    @Transactional(readOnly = true)
    public PromotionsDtos.CartOffers cartOffers(UUID person, String bearerToken, PromotionCartRequest request) {
        Asker asker = new Asker(person, bearerToken, request.deliveryPincode(), request.payment());
        Cart cart = price(request.items(), request.deliveryFeePaise());
        Instant now = clock.instant();
        String code = PromotionRules.code(request.code());
        Coded typed = code == null ? null : byCode(code);
        List<Promotion> live = repository.live(now);
        Set<UUID> listed = repository.listedFor(person, ids(live));
        List<Promotion> shown = new java.util.ArrayList<>(live.stream().filter(p -> p.terms().listed() && !p.terms().eligibility().singleUseCodes())
                .filter(p -> p.terms().eligibility().audience() != Audience.LISTED_PEOPLE || listed.contains(p.id())).toList());
        if (typed != null && shown.stream().noneMatch(p -> p.id().equals(typed.promotion().id()))) shown.add(0, typed.promotion());
        Map<UUID, Committed> used = repository.committed(ids(shown), counted(now));
        // The person's own unpaid hold is not a use here: their next checkout gives it back first (order-service PromotionCheckout).
        Map<UUID, Integer> mine = repository.personCounts(person, ids(shown), PAID_ONLY);
        Map<UUID, Integer> today = today(person, shown, now);
        BooleanSupplier earlierOrder = earlierOrder(asker);
        List<PromotionsDtos.CartOffer> offers = new java.util.ArrayList<>();
        for (Promotion promotion : shown) {
            NewPromotion terms = promotion.terms();
            PromotionRules.Basket basket = cart.basket(terms);
            long eligible = basket.eligible();
            long discount = PromotionRules.discount(terms, basket);
            long addMore = discount > 0 ? 0 : PromotionRules.addMore(terms, eligible);
            long reachable = discount > 0 ? discount : PromotionRules.discount(terms, basket.plus(addMore));
            Committed counts = used.getOrDefault(promotion.id(), Committed.NONE);
            // A cart short of the minimum is judged as if it reached it, so "add more" is shown only for offers it would then unlock.
            String refusal = eligible <= 0 ? "PROMO_NOT_FOR_THESE_DISHES" : PromotionRules.refusal(promotion.status(), terms, eligible + addMore, reachable,
                    counts.count(), counts.paise(), mine.getOrDefault(promotion.id(), 0), now);
            if (refusal == null) refusal = PromotionRules.scheduleRefusal(terms.eligibility(), now, today.getOrDefault(promotion.id(), 0));
            if (refusal == null) {
                try {
                    refusal = PromotionRules.eligibilityRefusal(terms.eligibility(), listed.contains(promotion.id()), asker.deliveryPincode(), earlierOrder);
                } catch (ApiProblem orderServiceDown) {
                    refusal = "PROMO_CHECK_UNAVAILABLE";
                }
            }
            if (refusal == null) refusal = PromotionRules.paymentRefusal(PromotionRules.payment(terms.payment()), asker.payment());
            boolean typedSingleUse = typed != null && typed.uniqueCode() != null && typed.promotion().id().equals(promotion.id());
            if (refusal == null && typedSingleUse && repository.uniqueCodeTaken(typed.uniqueCode(), ERASED, counted(now))) refusal = "PROMO_CODE_USED";
            PromotionsDtos.CartOfferState state = refusal != null ? PromotionsDtos.CartOfferState.LOCKED
                    : addMore > 0 ? PromotionsDtos.CartOfferState.ADD_MORE : PromotionsDtos.CartOfferState.APPLICABLE;
            offers.add(new PromotionsDtos.CartOffer(offer(promotion), state, refusal != null ? 0 : reachable, refusal != null ? 0 : addMore, refusal));
        }
        // live() lists ending soonest first and the sort is stable, so among equal savings the one ending soonest comes first.
        offers.sort(java.util.Comparator.comparingInt((PromotionsDtos.CartOffer o) -> o.state().ordinal())
                .thenComparing(o -> o.state() == PromotionsDtos.CartOfferState.ADD_MORE ? o.addMorePaise() : -o.discountPaise()));
        UUID best = offers.isEmpty() || offers.get(0).state() != PromotionsDtos.CartOfferState.APPLICABLE ? null : offers.get(0).offer().id();
        return new PromotionsDtos.CartOffers(cart.subtotal(), best, List.copyOf(offers));
    }

    /**
     * Reserves the discount for this person's checkout; budget, caps and the per-person limit are checked and taken under one lock.
     * deliveryFeePaise and deliveryPincode are the caller's word here: {@link #checkoutTerms} is where order-service proves them.
     */
    @Transactional
    public PromotionRedemption reserve(UUID person, String bearerToken, PromotionCartRequest request) {
        Asker asker = new Asker(person, bearerToken, request.deliveryPincode(), request.payment());
        Cart cart = price(request.items(), request.deliveryFeePaise()); // asks Catalog before any row lock
        Instant now = clock.instant();
        String code = PromotionRules.code(request.code());
        Coded typed = code != null ? byCode(code) : null;
        BooleanSupplier earlier = earlierOrder(asker);
        Promotion target = typed != null ? typed.promotion()
                : best(asker, earlier, cart, now).orElseThrow(() -> ApiProblem.unprocessable("NO_OFFER_APPLIES", "No offer applies to this cart"))
                .promotion();
        UUID promotionId = target.id();
        // Order service is asked before the row lock (the answer is remembered), so no HTTP call waits while the promotion is locked.
        if (target.terms().eligibility().audience() == Audience.NEW_CUSTOMERS) earlier.getAsBoolean();
        Promotion promotion = repository.promotion(promotionId, true).orElseThrow();
        String uniqueCode = typed == null ? null : typed.uniqueCode();
        Optional<PromotionRedemption> existing = repository.liveReservation(promotionId, person, now);
        if (existing.isPresent()) {
            throw new ApiProblem(409, "PROMO_RESERVATION_EXISTS", "You already reserved this offer", List.of(existing.get().id().toString()));
        }
        long discount = check(new Coded(promotion, uniqueCode), asker, earlier, cart, now);
        PromotionRedemption redemption = new PromotionRedemption(UUID.randomUUID(), promotionId, person, discount, cart.subtotal(),
                cart.eligible(promotion.terms()), RedemptionStatus.RESERVED, null, now.plus(reservationTtl), now, uniqueCode);
        // The payment is kept only for an offer limited to some payments (checkout and Finance compare it with the real one).
        repository.insertRedemption(redemption, request.deliveryPincode(),
                PromotionRules.payment(promotion.terms().payment()).limits() ? request.payment() : null, now);
        return repository.redemption(redemption.id(), false).orElseThrow();
    }

    /** Confirms a live reservation with the order it became. Repeating it with the same order is harmless. */
    @Transactional
    public PromotionRedemption confirm(UUID person, UUID redemptionId, UUID orderId) {
        PromotionRedemption found = own(person, redemptionId, false);
        repository.promotion(found.promotionId(), true); // same lock order as reserve()
        PromotionRedemption redemption = own(person, redemptionId, true);
        if (redemption.status() == RedemptionStatus.CONFIRMED) {
            if (orderId.equals(redemption.orderId())) return redemption;
            throw ApiProblem.conflict("REDEMPTION_CONFIRMED", "This offer is already used for another order");
        }
        if (redemption.status() != RedemptionStatus.RESERVED) throw ApiProblem.conflict("REDEMPTION_RELEASED", "This reservation was released");
        Instant now = clock.instant();
        if (!now.isBefore(redemption.expiresAt())) throw ApiProblem.conflict("REDEMPTION_EXPIRED", "This reservation expired; reserve the offer again");
        uniqueCodeFree(redemption, now);
        try {
            repository.setRedemption(redemptionId, RedemptionStatus.CONFIRMED, orderId, now);
        } catch (DuplicateKeyException stacked) {
            throw stacked(stacked);
        }
        return repository.redemption(redemptionId, false).orElseThrow();
    }

    @Transactional
    public void release(UUID person, UUID redemptionId) {
        PromotionRedemption redemption = own(person, redemptionId, true);
        if (redemption.status() == RedemptionStatus.CONFIRMED) {
            throw ApiProblem.conflict("REDEMPTION_CONFIRMED", "A used offer is given back by cancelling the order");
        }
        if (redemption.status() == RedemptionStatus.RESERVED) {
            repository.setRedemption(redemptionId, RedemptionStatus.RELEASED, null, clock.instant());
        }
    }

    /**
     * M24a: order-service confirms after Finance saw the net amount paid. The person may have paid after the reservation lapsed;
     * the discount was already taken off what they paid, so it is honoured while the budget and redemption cap still have room for it.
     */
    @Transactional
    public PromotionRedemption confirmPaid(UUID person, UUID redemptionId, UUID orderId) {
        notErased(person);
        PromotionRedemption found = own(person, redemptionId, false);
        Promotion promotion = repository.promotion(found.promotionId(), true).orElseThrow(); // same lock order as reserve()
        PromotionRedemption redemption = own(person, redemptionId, true);
        if (redemption.status() == RedemptionStatus.CONFIRMED) {
            if (orderId.equals(redemption.orderId())) return redemption;
            throw ApiProblem.conflict("REDEMPTION_CONFIRMED", "This offer is already used for another order");
        }
        // The customer may have released it themselves after paying the net amount: honour it like a lapsed one. Staff voids stay refused.
        boolean releasedByCustomer = redemption.status() == RedemptionStatus.RELEASED && redemption.orderId() == null;
        if (redemption.status() != RedemptionStatus.RESERVED && !releasedByCustomer) {
            throw ApiProblem.conflict("REDEMPTION_RELEASED", "This reservation was released");
        }
        Instant now = clock.instant();
        if (releasedByCustomer || !redemption.expiresAt().isAfter(counted(now))) {
            Committed used = repository.committed(List.of(promotion.id()), counted(now)).getOrDefault(promotion.id(), Committed.NONE);
            Committed with = new Committed(used.reserved(), used.confirmed() + 1, used.paise() + redemption.discountPaise());
            if (!hasRoomFor(promotion.terms(), with)) throw ApiProblem.conflict("REDEMPTION_EXPIRED", "This reservation lapsed and the offer has no room left");
        }
        uniqueCodeFree(redemption, now);
        try {
            repository.setRedemption(redemptionId, RedemptionStatus.CONFIRMED, orderId, now);
        } catch (DuplicateKeyException stacked) {
            throw stacked(stacked);
        }
        return repository.redemption(redemptionId, false).orElseThrow();
    }

    /** M24a: the funding and per-person limit of a person's redemption, read by order-service at checkout. */
    @Transactional(readOnly = true)
    public PromotionsInternalController.InternalRedemptionTerms checkoutTerms(UUID person, UUID redemptionId, boolean checksPayment, boolean checksPincode,
                                                                              Long deliveryFeePaise) {
        notErased(person);
        PromotionRedemption redemption = own(person, redemptionId, false);
        Promotion promotion = repository.promotion(redemption.promotionId(), false).orElseThrow();
        PromotionsDtos.PromotionPayment payment = PromotionRules.payment(promotion.terms().payment());
        // M28e: a caller that does not check the real payment (order-service before that wiring) is refused, so it never honours a
        // payment offer for another way to pay.
        if (payment.limits() && !checksPayment) {
            throw ApiProblem.conflict("PROMO_PAYMENT_CHECK_NEEDED", "This offer is limited to some payments; checkout must check the payment");
        }
        // M28a: likewise an area offer is refused to a caller that does not compare the order's own delivery pincode with the one given at reserve.
        List<String> prefixes = promotion.terms().eligibility().pincodePrefixes();
        if (!prefixes.isEmpty() && !checksPincode) {
            throw ApiProblem.conflict("PROMO_PINCODE_CHECK_NEEDED", "This offer is limited to some areas; checkout must check the delivery pincode");
        }
        // M28d: free delivery was reserved on the fee the caller stated; it is kept only when it is what the order's real fee gives.
        if (promotion.terms().discountKind() == PromotionsDtos.DiscountKind.FREE_DELIVERY) {
            if (deliveryFeePaise == null) {
                throw ApiProblem.conflict("PROMO_DELIVERY_FEE_CHECK_NEEDED", "Checkout must send the order's delivery fee to use this offer");
            }
            if (redemption.discountPaise() != PromotionRules.discount(promotion.terms(),
                    new PromotionRules.Basket(redemption.eligibleSubtotalPaise(), List.of(), deliveryFeePaise))) {
                throw ApiProblem.conflict("PROMO_DELIVERY_FEE_CHANGED", "The delivery fee is not the one this offer was reserved for");
            }
        }
        return new PromotionsInternalController.InternalRedemptionTerms(redemption.id(), redemption.promotionId(), redemption.discountPaise(),
                redemption.status(), promotion.terms().fundedBy(), promotion.terms().perPersonLimit(), payment.limits() ? payment : null,
                payment.limits() ? repository.redemptionPayment(redemption.id()) : null, prefixes.isEmpty() ? null : prefixes,
                prefixes.isEmpty() ? null : repository.redemptionPincode(redemption.id()), promotion.terms().discountKind());
    }

    /**
     * M24a: order-service gives the discount back when payment fails or lapses, or the order is cancelled before fulfilment.
     * A confirmed redemption is released only for the order it was confirmed with. Repeating it is harmless.
     */
    @Transactional
    public PromotionRedemption releaseForOrder(UUID person, UUID redemptionId, UUID orderId) {
        notErased(person);
        PromotionRedemption found = own(person, redemptionId, false);
        repository.promotion(found.promotionId(), true); // same lock order as reserve()
        PromotionRedemption redemption = own(person, redemptionId, true);
        if (redemption.status() == RedemptionStatus.CONFIRMED && (orderId == null || !orderId.equals(redemption.orderId()))) {
            throw ApiProblem.conflict("REDEMPTION_CONFIRMED", "This offer is used for another order");
        }
        if (redemption.status() == RedemptionStatus.RESERVED || redemption.status() == RedemptionStatus.CONFIRMED) {
            repository.setRedemption(redemptionId, RedemptionStatus.RELEASED, redemption.orderId(), clock.instant()); // keeps the order it served
        }
        return repository.redemption(redemptionId, false).orElseThrow();
    }

    @Transactional(readOnly = true)
    public List<AdminPromotion> adminPromotions() {
        List<Promotion> all = repository.promotions();
        Map<UUID, Committed> used = repository.committed(ids(all), counted(clock.instant()));
        return all.stream().map(p -> admin(p, used.getOrDefault(p.id(), Committed.NONE))).toList();
    }

    /** New promotions start as DRAFT; staff make them live with an update. */
    @Transactional
    public AdminPromotion createPromotion(UUID staff, NewPromotion request) {
        NewPromotion terms = valid(request, List.of());
        if (terms.code() != null && repository.uniqueCodeExists(terms.code())) throw codeInUse();
        UUID id = UUID.randomUUID();
        try {
            repository.insertPromotion(id, terms, staff, clock.instant());
        } catch (DuplicateKeyException taken) {
            throw codeInUse();
        }
        audit.record(PromotionsModule.ID, staff, "PROMOTION_CREATED", "promotion", id, Map.of("promotion", terms));
        return admin(repository.promotion(id, false).orElseThrow(), Committed.NONE);
    }

    @Transactional
    public AdminPromotion updatePromotion(UUID staff, UUID id, PromotionChange change) {
        Promotion named = repository.promotion(id, false).orElseThrow(() -> ApiProblem.notFound("PROMOTION_NOT_FOUND", "No such promotion"));
        // Catalog is asked (before the row lock) only about kitchens the promotion does not name yet, so a kitchen that has since
        // closed, or a Catalog outage, never stops staff from pausing or ending a promotion.
        // A request without eligibility (clients from before M28a) or dishes (before M28d) keeps the promotion's own, so it never widens it.
        NewPromotion requested = keepOmitted(change.promotion(), named.terms());
        NewPromotion terms = valid(requested, named.terms().kitchenIds());
        Promotion current = repository.promotion(id, true).orElseThrow();
        if (terms.code() != null && repository.uniqueCodeExists(terms.code())) throw codeInUse();
        if (change.expectedVersion() != current.version()) {
            throw new ApiProblem(412, "VERSION_MISMATCH", "This promotion changed since you loaded it; reload and try again");
        }
        if (current.status() == PromotionStatus.ENDED) throw ApiProblem.conflict("PROMOTION_ENDED", "An ended promotion cannot change; create a new one");
        if (!PromotionRules.statusChangeAllowed(current.status(), change.status())) {
            throw new ApiProblem(409, "INVALID_STATUS_CHANGE", "This status change is not possible", List.of(current.status() + " -> " + change.status()));
        }
        if (current.activatedAt() != null) {
            List<String> frozen = PromotionRules.frozenChanges(current.terms(), terms);
            if (!frozen.isEmpty()) {
                throw new ApiProblem(409, "TERMS_FROZEN", "This promotion has been live, so its terms cannot change; end it and create a new one", frozen);
            }
        }
        if (current.terms().eligibility().singleUseCodes() && !terms.eligibility().singleUseCodes() && repository.uniqueCodeCount(id) > 0) {
            throw ApiProblem.conflict("PROMOTION_HAS_CODES", "Single-use codes were made for this promotion, so it stays single-use");
        }
        Instant now = clock.instant();
        if (change.status() == PromotionStatus.ACTIVE && !now.isBefore(terms.endsAt())) {
            throw ApiProblem.unprocessable("PROMOTION_WINDOW_OVER", "The end time has passed");
        }
        Committed used = repository.committed(List.of(id), counted(now)).getOrDefault(id, Committed.NONE);
        if (!hasRoomFor(terms, used)) {
            throw new ApiProblem(409, "BELOW_COMMITTED", "More is already reserved or used than this allows",
                    List.of("committedPaise: " + used.paise(), "redemptions: " + used.count()));
        }
        Instant activatedAt = current.activatedAt() != null ? current.activatedAt() : change.status() == PromotionStatus.ACTIVE ? now : null;
        try {
            repository.updatePromotion(id, terms, change.status(), activatedAt, staff, now);
        } catch (DuplicateKeyException taken) {
            throw codeInUse();
        }
        String action = current.status() == change.status() ? "PROMOTION_UPDATED" : "PROMOTION_" + change.status().name();
        audit.record(PromotionsModule.ID, staff, action, "promotion", id, Map.of("promotion", terms, "version", current.version() + 1));
        return admin(repository.promotion(id, false).orElseThrow(), used);
    }

    @Transactional(readOnly = true)
    public PromotionRedemptionPage redemptions(UUID promotionId, String cursor, int limit) {
        repository.promotion(promotionId, false).orElseThrow(() -> ApiProblem.notFound("PROMOTION_NOT_FOUND", "No such promotion"));
        List<PromotionRedemption> rows = repository.redemptionsOfPromotion(promotionId, Cursor.decode(cursor), limit + 1);
        if (rows.size() <= limit) return new PromotionRedemptionPage(rows, null);
        PromotionRedemption last = rows.get(limit - 1);
        return new PromotionRedemptionPage(rows.subList(0, limit), new Cursor(last.createdAt(), last.id()).encode());
    }

    /** Staff give a reserved or used discount back to the budget (for example a confirmation no real order backs). Audited with the reason. */
    @Transactional
    public PromotionRedemption voidRedemption(UUID staff, UUID redemptionId, String reason) {
        PromotionRedemption found = repository.redemption(redemptionId, false)
                .orElseThrow(() -> ApiProblem.notFound("REDEMPTION_NOT_FOUND", "No such redemption"));
        repository.promotion(found.promotionId(), true); // same lock order as reserve() and confirm()
        PromotionRedemption redemption = repository.redemption(redemptionId, true)
                .orElseThrow(() -> ApiProblem.notFound("REDEMPTION_NOT_FOUND", "No such redemption"));
        if (redemption.status() == RedemptionStatus.RESERVED || redemption.status() == RedemptionStatus.CONFIRMED) {
            repository.setRedemption(redemptionId, RedemptionStatus.VOIDED, redemption.orderId(), clock.instant());
            audit.record(PromotionsModule.ID, staff, "REDEMPTION_VOIDED", "redemption", redemptionId, Map.of("promotionId", redemption.promotionId(),
                    "status", redemption.status().name(), "discountPaise", redemption.discountPaise(), "reason", reason.strip()));
        }
        return repository.redemption(redemptionId, false).orElseThrow();
    }

    /** M28a: staff add or remove people on a LISTED_PEOPLE promotion's list; audited with the counts (the ids stay in the table). */
    @Transactional
    public PromotionPeoplePage changePeople(UUID staff, UUID promotionId, PromotionPeopleChange change) {
        Promotion promotion = repository.promotion(promotionId, true).orElseThrow(() -> ApiProblem.notFound("PROMOTION_NOT_FOUND", "No such promotion"));
        if (promotion.terms().eligibility().audience() != Audience.LISTED_PEOPLE) {
            throw ApiProblem.conflict("PROMOTION_NOT_FOR_LISTED_PEOPLE", "Only a promotion for listed people has a list");
        }
        if (promotion.status() == PromotionStatus.ENDED) throw ApiProblem.conflict("PROMOTION_ENDED", "An ended promotion cannot change; create a new one");
        List<UUID> add = change.add() == null ? List.of() : change.add().stream().distinct().toList();
        List<UUID> remove = change.remove() == null ? List.of() : change.remove().stream().distinct().toList();
        Instant now = clock.instant();
        int removed = repository.removePeople(promotionId, remove);
        int added = repository.addPeople(promotionId, add, staff, now);
        audit.record(PromotionsModule.ID, staff, "PROMOTION_PEOPLE_CHANGED", "promotion", promotionId, Map.of("added", added, "removed", removed));
        return people(promotionId, null, 50);
    }

    @Transactional(readOnly = true)
    public PromotionPeoplePage people(UUID promotionId, String cursor, int limit) {
        repository.promotion(promotionId, false).orElseThrow(() -> ApiProblem.notFound("PROMOTION_NOT_FOUND", "No such promotion"));
        List<PromotionPerson> rows = repository.people(promotionId, Cursor.decode(cursor), limit + 1);
        if (rows.size() <= limit) return new PromotionPeoplePage(rows, null);
        PromotionPerson last = rows.get(limit - 1);
        return new PromotionPeoplePage(rows.subList(0, limit), new Cursor(last.addedAt(), last.personId()).encode());
    }

    /** M28a: staff generate single-use codes for a promotion made for them; each code works once. Audited with the count, not the codes. */
    @Transactional
    public PromotionCodeBatch generateCodes(UUID staff, UUID promotionId, int count, String prefix) {
        Promotion promotion = repository.promotion(promotionId, true).orElseThrow(() -> ApiProblem.notFound("PROMOTION_NOT_FOUND", "No such promotion"));
        if (!promotion.terms().eligibility().singleUseCodes()) {
            throw ApiProblem.conflict("PROMOTION_NOT_SINGLE_USE", "Only a promotion made for single-use codes gets them");
        }
        if (promotion.status() == PromotionStatus.ENDED) throw ApiProblem.conflict("PROMOTION_ENDED", "An ended promotion cannot change; create a new one");
        if (repository.uniqueCodeCount(promotionId) + count > MAX_CODES_PER_PROMOTION) {
            throw ApiProblem.conflict("TOO_MANY_CODES", "A promotion holds at most " + MAX_CODES_PER_PROMOTION + " codes");
        }
        String head = prefix == null ? "" : prefix.strip().toUpperCase(java.util.Locale.ROOT);
        Instant now = clock.instant();
        List<String> codes = new java.util.ArrayList<>();
        int attempts = 0;
        while (codes.size() < count) {
            if (++attempts > count * 3 + 10) throw ApiProblem.conflict("CODES_EXHAUSTED", "Could not make enough new codes; use another prefix");
            String code = head + randomCode(8);
            if (repository.promotionByCode(code).isPresent()) continue; // never a shared code's twin
            if (repository.insertUniqueCode(promotionId, code, staff, now)) codes.add(code);
        }
        audit.record(PromotionsModule.ID, staff, "PROMOTION_CODES_GENERATED", "promotion", promotionId, Map.of("count", count, "prefix", head));
        return new PromotionCodeBatch(List.copyOf(codes));
    }

    @Transactional(readOnly = true)
    public PromotionUniqueCodePage uniqueCodes(UUID promotionId, String cursor, int limit) {
        repository.promotion(promotionId, false).orElseThrow(() -> ApiProblem.notFound("PROMOTION_NOT_FOUND", "No such promotion"));
        List<PromotionUniqueCode> rows = repository.uniqueCodes(promotionId, Cursor.decode(cursor), limit + 1, counted(clock.instant()));
        if (rows.size() <= limit) return new PromotionUniqueCodePage(rows, null);
        PromotionUniqueCode last = rows.get(limit - 1);
        return new PromotionUniqueCodePage(rows.subList(0, limit), new Cursor(last.createdAt(), last.id()).encode());
    }

    static String randomCode(int length) {
        StringBuilder code = new StringBuilder(length);
        for (int i = 0; i < length; i++) code.append(CODE_ALPHABET.charAt(RANDOM.nextInt(CODE_ALPHABET.length())));
        return code.toString();
    }

    @Override
    public String moduleId() {
        return PromotionsModule.ID;
    }

    @Override
    public Map<String, Object> export(UUID person) {
        return Map.of("redemptions", repository.redemptionsOfPerson(person), "promotionLists", repository.promotionsListing(person),
                "redemptionDetails", repository.redemptionDetailsOfPerson(person));
    }

    @Override
    public int erase(UUID person) {
        Instant now = clock.instant();
        return repository.erase(person, ERASED, counted(now), now);
    }

    /** The discount, or the reason the promotion does not apply, with fresh counts. */
    private long check(Coded coded, Asker asker, BooleanSupplier earlierOrder, Cart cart, Instant now) {
        Promotion promotion = coded.promotion();
        Committed used = repository.committed(List.of(promotion.id()), counted(now)).getOrDefault(promotion.id(), Committed.NONE);
        int mine = repository.personCounts(asker.person(), List.of(promotion.id()), counted(now)).getOrDefault(promotion.id(), 0);
        long eligible = cart.eligible(promotion.terms());
        long discount = cart.discount(promotion.terms());
        String refusal = PromotionRules.refusal(promotion.status(), promotion.terms(), eligible, discount, used.count(), used.paise(), mine, now);
        if (refusal == null) refusal = PromotionRules.scheduleRefusal(promotion.terms().eligibility(), now, today(asker.person(), List.of(promotion), now)
                .getOrDefault(promotion.id(), 0));
        if (refusal == null) {
            boolean onList = !repository.listedFor(asker.person(), List.of(promotion.id())).isEmpty();
            refusal = PromotionRules.eligibilityRefusal(promotion.terms().eligibility(), onList, asker.deliveryPincode(), earlierOrder);
            if (refusal == null) refusal = PromotionRules.paymentRefusal(PromotionRules.payment(promotion.terms().payment()), asker.payment());
        }
        if (refusal == null && coded.uniqueCode() != null && repository.uniqueCodeTaken(coded.uniqueCode(), ERASED, counted(now))) {
            refusal = "PROMO_CODE_USED";
        }
        if (refusal != null) throw refused(refusal, promotion.terms());
        return discount;
    }

    /** Asks Order service at most once per request (an outage is remembered too), and only when a NEW_CUSTOMERS rule needs the answer. */
    private BooleanSupplier earlierOrder(Asker asker) {
        Boolean[] answer = new Boolean[1];
        RuntimeException[] failure = new RuntimeException[1];
        return () -> {
            if (failure[0] != null) throw failure[0];
            if (answer[0] == null) {
                try {
                    answer[0] = hasEarlierOrder(asker.bearerToken());
                } catch (RuntimeException unavailable) {
                    failure[0] = unavailable;
                    throw unavailable;
                }
            }
            return answer[0];
        };
    }

    private static ApiProblem stacked(DuplicateKeyException duplicate) {
        String message = String.valueOf(duplicate.getMessage());
        if (message.contains("redemption_unique_code_idx")) return ApiProblem.conflict("PROMO_CODE_USED", "This code has already been used");
        return ApiProblem.conflict("ORDER_HAS_PROMOTION", "This order already uses another offer");
    }

    private static NewPromotion keepOmitted(NewPromotion t, NewPromotion stored) {
        return new NewPromotion(t.name(), t.title(), t.description(), t.code(), t.discountKind(), t.percentOff(), t.flatPaise(), t.maxDiscountPaise(),
                t.minOrderPaise(), t.kitchenIds(), t.fundedBy(), t.perPersonLimit(), t.totalBudgetPaise(), t.maxRedemptions(), t.startsAt(), t.endsAt(),
                t.listed(), t.eligibility() != null ? t.eligibility() : stored.eligibility(), t.dishes() != null ? t.dishes() : stored.dishes(),
                t.payment() != null ? t.payment() : stored.payment());
    }

    private boolean hasEarlierOrder(String bearerToken) {
        String cursor = null;
        for (int page = 0; page < EARLIER_ORDER_PAGES; page++) {
            OrderGateway.OrderPage orders = this.orders.customerOrderPage(bearerToken, cursor);
            if (orders.orders().stream().anyMatch(order -> PromotionRules.countsAsEarlierOrder(order.status()))) return true;
            if (orders.nextCursor() == null) return false;
            cursor = orders.nextCursor();
        }
        return true;
    }

    /** M28b: the person's uses today (India time) of the promotions that have a daily limit; asks the database only for those. */
    private Map<UUID, Integer> today(UUID person, List<Promotion> promotions, Instant now) {
        List<UUID> limited = promotions.stream().filter(p -> p.terms().eligibility().perPersonDailyLimit() != null).map(Promotion::id).toList();
        return repository.personCountsSince(person, limited, counted(now), PromotionRules.startOfIndiaDay(now));
    }

    /** A single-use code another order used, or another checkout holds, cannot be confirmed twice. */
    private void uniqueCodeFree(PromotionRedemption redemption, Instant now) {
        if (redemption.uniqueCode() != null && repository.uniqueCodeTaken(redemption.uniqueCode(), redemption.id(), counted(now))) {
            throw ApiProblem.conflict("PROMO_CODE_USED", "This code has already been used");
        }
    }

    /** The largest discount among offers without a code; live() lists them ending soonest first, which wins a tie. */
    private Optional<Choice> best(Asker asker, BooleanSupplier earlierOrder, Cart cart, Instant now) {
        List<Promotion> automatic = repository.live(now).stream().filter(p -> p.terms().code() == null && !p.terms().eligibility().singleUseCodes()).toList();
        Map<UUID, Committed> used = repository.committed(ids(automatic), counted(now));
        Map<UUID, Integer> mine = repository.personCounts(asker.person(), ids(automatic), counted(now));
        Set<UUID> listed = repository.listedFor(asker.person(), ids(automatic));
        Map<UUID, Integer> today = today(asker.person(), automatic, now);
        Choice best = null;
        for (Promotion promotion : automatic) {
            long eligible = cart.eligible(promotion.terms());
            long discount = cart.discount(promotion.terms());
            Committed counts = used.getOrDefault(promotion.id(), Committed.NONE);
            String refusal = PromotionRules.refusal(promotion.status(), promotion.terms(), eligible, discount, counts.count(), counts.paise(),
                    mine.getOrDefault(promotion.id(), 0), now);
            if (refusal == null) refusal = PromotionRules.scheduleRefusal(promotion.terms().eligibility(), now, today.getOrDefault(promotion.id(), 0));
            if (refusal == null) refusal = PromotionRules.paymentRefusal(PromotionRules.payment(promotion.terms().payment()), asker.payment());
            if (refusal != null || (best != null && discount <= best.discount())) continue;
            String notFor;
            try {
                notFor = PromotionRules.eligibilityRefusal(promotion.terms().eligibility(), listed.contains(promotion.id()), asker.deliveryPincode(), earlierOrder);
            } catch (ApiProblem orderServiceDown) {
                continue; // a first-order offer that cannot be checked is skipped; the other automatic offers still apply
            }
            if (notFor == null) best = new Choice(promotion, eligible, discount);
        }
        return Optional.ofNullable(best);
    }

    private Cart price(List<PromotionCartItem> items, Long deliveryFeePaise) {
        Map<UUID, Integer> quantities = new LinkedHashMap<>();
        items.forEach(item -> quantities.merge(item.menuItemId(), item.quantity(), Integer::sum));
        Map<UUID, MenuItem> live = catalog.purchasable(quantities.keySet());
        List<String> unavailable = quantities.keySet().stream().filter(id -> live.get(id) == null || live.get(id).pricePaise() == null)
                .map(UUID::toString).toList();
        if (!unavailable.isEmpty()) throw new ApiProblem(409, "ITEMS_UNAVAILABLE", "Some dishes cannot be bought right now", unavailable);
        Map<UUID, Line> lines = new LinkedHashMap<>();
        long subtotal = 0;
        for (Map.Entry<UUID, Integer> line : quantities.entrySet()) {
            MenuItem item = live.get(line.getKey());
            lines.put(line.getKey(), new Line(item.kitchenId(), item.pricePaise().longValue(), line.getValue()));
            subtotal = Math.addExact(subtotal, Math.multiplyExact(item.pricePaise().longValue(), line.getValue().longValue()));
        }
        return new Cart(lines, subtotal, deliveryFeePaise);
    }

    private NewPromotion valid(NewPromotion request, List<UUID> alreadyNamed) {
        NewPromotion terms = PromotionRules.normalise(request);
        List<String> problems = PromotionRules.invalid(terms);
        if (!problems.isEmpty()) throw new ApiProblem(400, "INVALID_PROMOTION", "The promotion's terms do not fit together", problems);
        List<String> unknown = terms.kitchenIds().stream().filter(id -> !alreadyNamed.contains(id)).filter(id -> !catalog.kitchenExists(id))
                .map(UUID::toString).toList();
        if (!unknown.isEmpty()) throw new ApiProblem(400, "UNKNOWN_KITCHEN", "Catalog does not know these kitchens", unknown);
        return terms;
    }

    /** The placeholder that erased redemptions carry is nobody: internal callers cannot act on erased people's rows. */
    private static void notErased(UUID person) {
        if (ERASED.equals(person)) throw ApiProblem.notFound("REDEMPTION_NOT_FOUND", "No such redemption");
    }

    private PromotionRedemption own(UUID person, UUID redemptionId, boolean forUpdate) {
        // Another person's redemption answers like a missing one, so redemption ids reveal nothing.
        return repository.redemption(redemptionId, forUpdate).filter(redemption -> redemption.personId().equals(person))
                .orElseThrow(() -> ApiProblem.notFound("REDEMPTION_NOT_FOUND", "No such redemption"));
    }

    private static boolean hasRoom(NewPromotion terms, Committed used) {
        return used.paise() < terms.totalBudgetPaise() && (terms.maxRedemptions() == null || used.count() < terms.maxRedemptions());
    }

    private static boolean hasRoomFor(NewPromotion terms, Committed used) {
        return used.paise() <= terms.totalBudgetPaise() && (terms.maxRedemptions() == null || used.count() <= terms.maxRedemptions());
    }

    /** Tells order-service that a way to pay alone is not enough for this offer (it cannot check the app, network or bank). */
    private static List<String> paymentDetail(NewPromotion terms) {
        PromotionsDtos.PromotionPayment payment = PromotionRules.payment(terms.payment());
        return payment.upiApps().isEmpty() && payment.cardNetworks().isEmpty() && payment.cardBinPrefixes().isEmpty() ? List.of() : List.of("PAYMENT_DETAIL_LIMIT");
    }

    private static ApiProblem refused(String code, NewPromotion terms) {
        return switch (code) {
            case "PROMO_ENDED" -> ApiProblem.unprocessable(code, "This offer has ended");
            case "PROMO_NOT_ACTIVE" -> ApiProblem.unprocessable(code, "This offer is not active right now");
            case "PROMO_NOT_FOR_THESE_DISHES" -> ApiProblem.unprocessable(code, "This offer is for other kitchens or dishes");
            case "PROMO_ADD_MORE_ITEMS" -> new ApiProblem(422, code, "Add more of the offer's dishes to get the free ones",
                    List.of("buyQuantity: " + PromotionRules.dishes(terms.dishes()).buyQuantity(), "freeQuantity: " + PromotionRules.dishes(terms.dishes()).freeQuantity()));
            case "PROMO_PAYMENT_NEEDED" -> new ApiProblem(422, code, "Choose how you will pay to use this offer", paymentDetail(terms));
            case "PROMO_NOT_FOR_THIS_PAYMENT" -> new ApiProblem(422, code, "This offer is for another way to pay", paymentDetail(terms));
            case "PROMO_NO_DELIVERY_FEE" -> ApiProblem.unprocessable(code, "This order has no delivery fee to take off");
            case "PROMO_MIN_ORDER" -> new ApiProblem(422, code, "Add more to your cart to use this offer", List.of("minOrderPaise: " + terms.minOrderPaise()));
            case "PROMO_PERSON_LIMIT" -> ApiProblem.conflict(code, "You have already used this offer");
            case "PROMO_NOT_FOR_YOU" -> ApiProblem.unprocessable(code, "This offer is not available on your account");
            case "PROMO_PINCODE_NEEDED" -> ApiProblem.unprocessable(code, "Choose your delivery address to use this offer");
            case "PROMO_NOT_IN_YOUR_AREA" -> ApiProblem.unprocessable(code, "This offer is not available at your delivery address");
            case "PROMO_NEW_CUSTOMERS_ONLY" -> ApiProblem.unprocessable(code, "This offer is for your first order only");
            case "PROMO_CODE_USED" -> ApiProblem.conflict(code, "This code has already been used");
            case "PROMO_NOT_TODAY" -> new ApiProblem(422, code, "This offer is not available today",
                    terms.eligibility().daysOfWeek().stream().map(Enum::name).toList());
            case "PROMO_NOT_NOW" -> new ApiProblem(422, code, "This offer is available only at certain hours",
                    List.of(terms.eligibility().fromTimeIst() + "-" + terms.eligibility().untilTimeIst() + " IST"));
            case "PROMO_DAILY_LIMIT" -> ApiProblem.conflict(code, "You have used this offer as often as allowed today");
            default -> ApiProblem.conflict(code, "This offer has run out");
        };
    }

    /** A shared code, or else a single-use one. A draft's code answers like an unknown one, so codes cannot be discovered before launch. */
    private Coded byCode(String code) {
        Optional<Coded> shared = repository.promotionByCode(code).map(promotion -> new Coded(promotion, null));
        Optional<Coded> coded = shared.isPresent() ? shared : repository.promotionOfUniqueCode(code)
                .flatMap(id -> repository.promotion(id, false)).map(promotion -> new Coded(promotion, code));
        return coded.filter(found -> found.promotion().status() != PromotionStatus.DRAFT)
                .orElseThrow(() -> ApiProblem.notFound("PROMO_CODE_UNKNOWN", "This code is not valid"));
    }

    private static ApiProblem codeInUse() {
        return ApiProblem.conflict("CODE_IN_USE", "Another promotion already uses this code");
    }

    private static PromotionOffer offer(Promotion promotion) {
        NewPromotion t = promotion.terms();
        return new PromotionOffer(promotion.id(), t.title(), t.description(), t.code(), t.discountKind(), t.percentOff(), t.flatPaise(),
                t.maxDiscountPaise(), t.minOrderPaise(), t.kitchenIds(), t.endsAt(), t.eligibility().audience() == Audience.NEW_CUSTOMERS,
                t.eligibility().pincodePrefixes(), t.eligibility().daysOfWeek(), t.eligibility().fromTimeIst(), t.eligibility().untilTimeIst(),
                PromotionRules.dishes(t.dishes()).menuItemIds(), PromotionRules.dishes(t.dishes()).buyQuantity(), PromotionRules.dishes(t.dishes()).freeQuantity(),
                PromotionRules.payment(t.payment()).methods(), PromotionRules.payment(t.payment()).upiApps(), PromotionRules.payment(t.payment()).cardNetworks());
    }

    private static AdminPromotion admin(Promotion promotion, Committed used) {
        return new AdminPromotion(promotion.id(), promotion.terms(), promotion.status(), promotion.activatedAt(), promotion.version(),
                promotion.updatedAt(), used.reserved(), used.confirmed(), used.paise());
    }

    private static List<UUID> ids(List<Promotion> promotions) {
        return promotions.stream().map(Promotion::id).toList();
    }

    /** A reservedAfter no hold reaches: only confirmed redemptions count. */
    private static final Instant PAID_ONLY = Instant.parse("9999-01-01T00:00:00Z");

    private static Instant counted(Instant now) {
        return now.minus(EXPIRY_GRACE);
    }
}
