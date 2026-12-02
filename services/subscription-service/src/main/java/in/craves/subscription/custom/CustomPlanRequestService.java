package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.CreatePlanMeal;
import in.craves.subscription.custom.CustomPlanModels.CreatePlanRequest;
import in.craves.subscription.custom.CustomPlanModels.EligibleChef;
import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.custom.CustomPlanModels.MealResponse;
import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.NewMeal;
import in.craves.subscription.custom.CustomPlanModels.PlanRequestResponse;
import in.craves.subscription.custom.CustomPlanModels.ReplaceChefRequest;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.custom.CustomPlanModels.SlotState;
import in.craves.subscription.custom.CustomPlanModels.SuggestionAnswerRequest;
import in.craves.subscription.custom.CustomPlanModels.SuggestionResponse;
import in.craves.subscription.custom.CustomPlanModels.SuggestionRow;
import in.craves.subscription.exception.ApiException;
import in.craves.subscription.repository.SubscriptionRepository;
import in.craves.subscription.schedule.PlanCatalogClient;
import in.craves.subscription.schedule.PlanCatalogClient.MenuItem;
import in.craves.subscription.security.CurrentUser;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

@Service
public class CustomPlanRequestService {
    private static final Pattern IDEMPOTENCY_KEY = Pattern.compile("^[A-Za-z0-9._:-]{8,128}$");
    private static final Set<String> LENGTHS = Set.of("WEEKLY", "FORTNIGHTLY", "MONTHLY");
    private static final Set<String> SLOTS = Set.of("BREAKFAST", "LUNCH", "DINNER");
    private static final int RADIUS_METRES = 10_000;
    private static final String[] DAYS = {"", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"};

    private final CustomPlanProperties properties;
    private final CustomPlanRepository repository;
    private final CustomPlanEligibility eligibility;
    private final PlanCatalogClient catalog;
    private final SubscriptionRepository subscriptions;
    private final CustomPlanSwapService swaps;
    private final CustomPlanNotifier notifier;
    private final Clock clock;

    @Autowired
    public CustomPlanRequestService(CustomPlanProperties properties, CustomPlanRepository repository,
                                    CustomPlanEligibility eligibility, PlanCatalogClient catalog,
                                    SubscriptionRepository subscriptions, CustomPlanSwapService swaps,
                                    CustomPlanNotifier notifier) {
        this(properties, repository, eligibility, catalog, subscriptions, swaps, notifier, Clock.systemUTC());
    }

    CustomPlanRequestService(CustomPlanProperties properties, CustomPlanRepository repository,
                             CustomPlanEligibility eligibility, PlanCatalogClient catalog,
                             SubscriptionRepository subscriptions, CustomPlanSwapService swaps,
                             CustomPlanNotifier notifier, Clock clock) {
        this.properties = properties;
        this.repository = repository;
        this.eligibility = eligibility;
        this.catalog = catalog;
        this.subscriptions = subscriptions;
        this.swaps = swaps;
        this.notifier = notifier;
        this.clock = clock;
    }

    public List<EligibleChef> eligibleChefs(UUID addressId, int isoDayOfWeek, String mealSlotCode, CurrentUser user) {
        requireCustomer(user);
        if (isoDayOfWeek < 1 || isoDayOfWeek > 6 || !SLOTS.contains(mealSlotCode)) {
            throw ApiException.badRequest("INVALID_MEAL", "Choose a day from Monday to Saturday and breakfast, lunch or dinner");
        }
        return eligibility.chefsFor(user.identityId(), addressId, isoDayOfWeek, mealSlotCode);
    }

    @Transactional
    public PlanRequestResponse create(CreatePlanRequest request, String idempotencyKey, CurrentUser user) {
        requireCustomer(user);
        requireNoDeletionPending(user);
        String key = normalizeKey(idempotencyKey);
        var existing = repository.findByEnrollmentKey(user.identityId(), key);
        if (existing.isPresent()) {
            return view(existing.get());
        }
        if (request == null || request.billingPeriod() == null || !LENGTHS.contains(request.billingPeriod())) {
            throw ApiException.badRequest("INVALID_LENGTH", "Choose a weekly, fortnightly or monthly plan");
        }
        List<CreatePlanMeal> meals = request.meals();
        if (meals == null || meals.isEmpty() || meals.size() > 18) {
            throw ApiException.badRequest("INVALID_MEALS", "Choose between 1 and 18 meals");
        }
        Set<String> seen = new HashSet<>();
        for (CreatePlanMeal m : meals) {
            if (m == null || m.isoDayOfWeek() == null || m.isoDayOfWeek() < 1 || m.isoDayOfWeek() > 6
                || m.mealSlotCode() == null || !SLOTS.contains(m.mealSlotCode())
                || m.quantity() == null || m.quantity() < 1 || m.quantity() > 20
                || m.chefIdentityId() == null || m.menuItemId() == null) {
                throw ApiException.badRequest("INVALID_MEAL",
                    "Each meal needs a day from Monday to Saturday, a slot, a chef, a dish and a quantity of 1 to 20");
            }
            if (!seen.add(m.isoDayOfWeek() + m.mealSlotCode())) {
                throw ApiException.badRequest("DUPLICATE_MEAL_SLOT", "Only one meal can go in each day and slot");
            }
        }
        String[] who = eligibility.customerNameAndArea(user.identityId(), request.deliveryAddressId())
            .orElseThrow(() -> ApiException.badRequest("DELIVERY_ADDRESS_REQUIRED", "Choose one of your saved delivery addresses"));

        Map<UUID, KitchenRef> kitchens = new HashMap<>();
        for (UUID chef : new LinkedHashSet<>(meals.stream().map(CreatePlanMeal::chefIdentityId).toList())) {
            kitchens.put(chef, checkedKitchen(user.identityId(), request.deliveryAddressId(), chef));
        }
        List<NewMeal> toStore = new ArrayList<>();
        for (CreatePlanMeal m : meals) {
            toStore.add(validatedMeal(m.isoDayOfWeek(), m.mealSlotCode(), m.chefIdentityId(), m.menuItemId(), m.quantity(),
                kitchens.get(m.chefIdentityId())));
        }

        Instant answerBy = clock.instant().plusSeconds(3600L * properties.getChefAnswerHours());
        RequestRow row;
        try {
            row = repository.insertRequest(user.identityId(), who[0], who[1], request.deliveryAddressId(),
                request.billingPeriod(), key);
        } catch (DuplicateKeyException e) {
            throw ApiException.conflict("PLAN_REQUEST_ALREADY_OPEN", "You already have a custom plan request open");
        }
        toStore.forEach(n -> repository.insertMeal(row.id(), n, answerBy, false, null));
        repository.recordEvent(row.id(), null, user.identityId(), "CUSTOMER", "REQUEST_SENT", "{}");
        toStore.stream().collect(java.util.stream.Collectors.groupingBy(NewMeal::chefIdentityId, LinkedHashMap::new,
            java.util.stream.Collectors.counting()))
            .forEach((chef, count) -> notifier.newRequest(row.id(), chef, who[0], count.intValue()));
        return view(row);
    }

    public List<PlanRequestResponse> listMine(CurrentUser user) {
        requireCustomer(user);
        return repository.listForCustomer(user.identityId(), 10).stream().map(this::view).toList();
    }

    public PlanRequestResponse getMine(UUID requestId, CurrentUser user) {
        requireCustomer(user);
        return view(owned(repository.findRequest(requestId).orElse(null), user));
    }

    /** Kitchen active and delivering to the address; shared by create and replaceChef. */
    private KitchenRef checkedKitchen(UUID customer, UUID addressId, UUID chef) {
        KitchenRef kitchen = eligibility.kitchenOf(chef).orElseThrow(() ->
            ApiException.badRequest("CHEF_OUT_OF_RANGE", "This kitchen is not available for custom plans"));
        if (!subscriptions.isAddressNearChef(customer, addressId, chef, RADIUS_METRES)) {
            throw ApiException.badRequest("CHEF_OUT_OF_RANGE", kitchen.kitchenName() + " does not deliver to this address");
        }
        return kitchen;
    }

    /** Dish sellable and owned, chef has room; shared by create and replaceChef. */
    private NewMeal validatedMeal(int day, String slot, UUID chef, UUID menuItemId, int quantity, KitchenRef kitchen) {
        MenuItem item = sellable(menuItemId, chef, kitchen);
        if (!eligibility.hasRoom(chef, menuItemId, day, slot, quantity)) {
            throw ApiException.conflict("CHEF_FULL", kitchen.kitchenName() + " is full on " + DAYS[day] + " " + slot.toLowerCase());
        }
        return new NewMeal(day, slot, chef, kitchen.kitchenId(), kitchen.kitchenName(), menuItemId, item.itemName(), quantity, item.price());
    }

    @Transactional
    public PlanRequestResponse answerSuggestion(UUID requestId, UUID mealId, SuggestionAnswerRequest request, CurrentUser user) {
        requireCustomer(user);
        RequestRow row = owned(repository.lockRequest(requestId).orElse(null), user);
        requireWaiting(row);
        MealRow meal = repository.findMeal(requestId, mealId).orElseThrow(CustomPlanRequestService::notFound);
        SuggestionRow s = repository.openSuggestionForMeal(mealId).orElse(null);
        if (s == null || !"WAITING_CUSTOMER".equals(s.status()) || meal.status() != MealStatus.SUGGESTED) {
            throw ApiException.conflict("NO_OPEN_SUGGESTION", "There is no suggestion to answer for this meal");
        }
        requireInTime(meal);
        String answer = request == null ? null : request.answer();
        if (s.swapWithMealId() != null) {
            if (!"ACCEPT".equals(answer) && !"DECLINE".equals(answer)) {
                throw ApiException.badRequest("INVALID_ANSWER", "Answer ACCEPT or DECLINE");
            }
            if ("ACCEPT".equals(answer)) {
                requireSuggestedDishOnSale(s, meal);
            }
            swaps.customerAnswered(row, meal, s, "ACCEPT".equals(answer));
            return view(repository.findRequest(requestId).orElse(row));
        }
        if ("DECLINE".equals(answer)) {
            throw ApiException.badRequest("DECLINE_NOT_ALLOWED", "Accept the change, choose another chef, or cancel the request");
        }
        if (!"ACCEPT".equals(answer)) {
            throw ApiException.badRequest("INVALID_ANSWER", "Answer ACCEPT or DECLINE");
        }
        requireSuggestedDishOnSale(s, meal);
        if (s.isoDayOfWeek() != null) {
            SlotState state = CustomPlanRules.slotState(meal, repository.liveMeals(requestId),
                repository.mealsInAnOpenSuggestion(requestId), s.isoDayOfWeek(), s.mealSlotCode());
            UUID dish = s.menuItemId() != null ? s.menuItemId() : meal.menuItemId();
            boolean free = state == SlotState.FREE
                && eligibility.hasRoom(meal.chefIdentityId(), dish, s.isoDayOfWeek(), s.mealSlotCode(), meal.quantity());
            if (!free) {
                throw ApiException.conflict("SLOT_NOT_AVAILABLE", "That day and slot is no longer free");
            }
        }
        if (s.menuItemId() != null) {
            repository.applyDish(mealId, s.menuItemId(), s.itemName(), s.unitPrice());
        }
        if (s.isoDayOfWeek() != null) {
            repository.applySlot(mealId, s.isoDayOfWeek(), s.mealSlotCode());
        }
        repository.moveSuggestion(s.id(), "WAITING_CUSTOMER", "ACCEPTED");
        if (!repository.moveMeal(mealId, MealStatus.SUGGESTED, MealStatus.ACCEPTED, null)) {
            throw ApiException.conflict("NO_OPEN_SUGGESTION", "There is no suggestion to answer for this meal");
        }
        repository.recordEvent(requestId, mealId, user.identityId(), "CUSTOMER", "SUGGESTION_ACCEPTED", "{}");
        settle(requestId);
        return view(repository.findRequest(requestId).orElse(row));
    }

    /** Spec 6.2: a suggested dish taken off sale since the chef suggested it cannot be accepted. */
    private void requireSuggestedDishOnSale(SuggestionRow s, MealRow meal) {
        if (s.menuItemId() != null) {
            sellable(s.menuItemId(), meal.chefIdentityId(), new KitchenRef(meal.kitchenId(), meal.kitchenName(), meal.chefIdentityId()));
        }
    }

    @Transactional
    public PlanRequestResponse replaceChef(UUID requestId, UUID mealId, ReplaceChefRequest request, CurrentUser user) {
        requireCustomer(user);
        requireNoDeletionPending(user);
        RequestRow row = owned(repository.lockRequest(requestId).orElse(null), user);
        requireWaiting(row);
        MealRow meal = repository.findMeal(requestId, mealId).orElseThrow(CustomPlanRequestService::notFound);
        CustomPlanRules.requireMayReplace(meal);
        requireInTime(meal);
        if (request == null || request.chefIdentityId() == null || request.menuItemId() == null
            || (request.quantity() != null && (request.quantity() < 1 || request.quantity() > 20))) {
            throw ApiException.badRequest("INVALID_MEAL", "Choose a chef, a dish and a quantity of 1 to 20");
        }
        if (request.chefIdentityId().equals(meal.chefIdentityId()) && request.menuItemId().equals(meal.menuItemId())) {
            throw ApiException.badRequest("SAME_MEAL", "Choose another chef or another dish");
        }
        KitchenRef kitchen = checkedKitchen(user.identityId(), row.deliveryAddressId(), request.chefIdentityId());
        NewMeal replacement = validatedMeal(meal.isoDayOfWeek(), meal.mealSlotCode(), request.chefIdentityId(), request.menuItemId(),
            request.quantity() != null ? request.quantity() : meal.quantity(), kitchen);
        if (!repository.moveMeal(mealId, meal.status(), MealStatus.REPLACED, null)) {
            throw ApiException.conflict("MEAL_NOT_REPLACEABLE", "This meal cannot be replaced now");
        }
        repository.openSuggestionForMeal(mealId).ifPresent(s -> repository.moveSuggestion(s.id(), "WAITING_CUSTOMER", "DECLINED"));
        Instant answerBy = clock.instant().plusSeconds(3600L * properties.getChefAnswerHours());
        UUID newMealId = repository.insertMeal(requestId, replacement, answerBy, true, mealId);
        repository.recordEvent(requestId, mealId, user.identityId(), "CUSTOMER", "MEAL_REPLACED", "{}");
        swaps.targetChanged(row, meal);
        notifier.newRequestForReplacement(requestId, replacement.chefIdentityId(), newMealId, row.customerFirstName(),
            (int) repository.liveMeals(requestId).stream().filter(m -> m.chefIdentityId().equals(replacement.chefIdentityId())).count());
        return view(repository.findRequest(requestId).orElse(row));
    }

    /** Moves the request to READY_TO_PAY once every live meal is accepted. */
    void settle(UUID requestId) {
        List<MealRow> live = repository.liveMeals(requestId);
        if (live.isEmpty() || CustomPlanRules.settle(live) != RequestStatus.READY_TO_PAY) {
            return;
        }
        if (repository.markReadyToPay(requestId, clock.instant().plusSeconds(3600L * properties.getPayHours()))) {
            repository.recordEvent(requestId, null, null, "SYSTEM", "REQUEST_READY_TO_PAY", "{}");
            repository.findRequest(requestId).ifPresent(r -> notifier.readyToPay(requestId, r.customerIdentityId()));
        }
    }

    /** The sweep closes a request whose customer stayed silent; until it runs, a late answer or replacement is refused as it would be afterwards. */
    private void requireInTime(MealRow meal) {
        if (CustomPlanRules.overdue(meal, clock.instant())) {
            throw ApiException.conflict("REQUEST_CLOSED", "The time to answer has passed, so this request is closed");
        }
    }

    private static void requireWaiting(RequestRow row) {
        if (row.status() != RequestStatus.WAITING) {
            throw ApiException.conflict("REQUEST_CLOSED", "This request is already closed");
        }
    }

    private static ApiException notFound() {
        return ApiException.notFound("PLAN_REQUEST_NOT_FOUND", "Plan request was not found");
    }

    @Transactional
    public PlanRequestResponse cancel(UUID requestId, CurrentUser user) {
        requireCustomer(user);
        RequestRow row = owned(repository.lockRequest(requestId).orElse(null), user);
        if (row.status() != RequestStatus.WAITING && row.status() != RequestStatus.READY_TO_PAY) {
            throw ApiException.conflict("REQUEST_CLOSED", "This request is already closed");
        }
        boolean closed = repository.closeRequest(requestId, RequestStatus.CANCELLED, "CUSTOMER_CANCELLED");
        repository.recordEvent(requestId, null, user.identityId(), "CUSTOMER", "REQUEST_CANCELLED", "{}");
        if (closed) {
            notifier.requestClosed(requestId, row.customerIdentityId(), "CUSTOMER", "CUSTOMER_CANCELLED");
            repository.chefsOf(requestId).forEach(chef -> notifier.requestClosed(requestId, chef, "CHEF", "CUSTOMER_CANCELLED"));
        }
        return view(repository.findRequest(requestId).orElse(row));
    }

    PlanRequestResponse view(RequestRow row) {
        List<MealRow> live = repository.liveMeals(row.id());
        List<MealResponse> meals = live.stream().map(this::mealResponse).toList();
        return new PlanRequestResponse(row.id(), row.status().name(), row.closeReason(), row.billingPeriod(),
            CustomPlanModels.weeks(row.billingPeriod()), row.deliveryAddressId(), row.payBy(),
            CustomPlanRules.weeklyPrice(live), CustomPlanRules.totalPrice(live, row.billingPeriod()), row.currency(),
            row.createdAt(), meals);
    }

    MealResponse mealResponse(MealRow m) {
        return new MealResponse(m.id(), m.isoDayOfWeek(), m.mealSlotCode(),
            m.chefIdentityId(), m.kitchenId(), m.kitchenName(), m.menuItemId(), m.itemName(), m.quantity(), m.unitPrice(),
            m.status().name(), m.answerBy(), m.replacementUsed(),
            repository.openSuggestionForMeal(m.id()).map(CustomPlanRequestService::suggestion).orElse(null));
    }

    private static SuggestionResponse suggestion(SuggestionRow s) {
        boolean dish = s.menuItemId() != null;
        boolean slot = s.isoDayOfWeek() != null && s.mealSlotCode() != null;
        String kind = s.swapWithMealId() != null ? "SWAP" : dish && slot ? "DISH_AND_SLOT" : dish ? "DISH" : "SLOT";
        return new SuggestionResponse(s.id(), kind, s.menuItemId(), s.itemName(), s.unitPrice(), s.isoDayOfWeek(),
            s.mealSlotCode(), s.swapWithMealId(), s.note(), s.status());
    }

    MenuItem sellable(UUID menuItemId, UUID chef, KitchenRef kitchen) {
        try {
            return catalog.requireSellableOwnedItem(menuItemId, chef);
        } catch (ResponseStatusException e) {
            int code = e.getStatusCode().value();
            if (code == 409 || code == 403) {
                throw ApiException.conflict("DISH_NOT_AVAILABLE", "A dish from " + kitchen.kitchenName() + " is no longer available");
            }
            throw unavailable();
        } catch (RestClientException e) {
            throw unavailable();
        }
    }

    private static ApiException unavailable() {
        return new ApiException(503, "CATALOG_UNAVAILABLE", "Dishes cannot be checked right now. Try again shortly.");
    }

    private static RequestRow owned(RequestRow row, CurrentUser user) {
        if (row == null || !row.customerIdentityId().equals(user.identityId())) {
            throw ApiException.notFound("PLAN_REQUEST_NOT_FOUND", "Plan request was not found");
        }
        return row;
    }

    private void requireCustomer(CurrentUser user) {
        properties.requireEnabled();
        if (user == null || !user.hasRole("CUSTOMER")) {
            throw ApiException.forbidden("ROLE_NOT_ALLOWED", "User does not have the required role");
        }
    }

    /** Only on routes that commit the customer to new work; reading and cancelling stay open during the deletion window. */
    private static void requireNoDeletionPending(CurrentUser user) {
        if (user.deletionPendingFor("CUSTOMER")) {
            throw ApiException.conflict("ACCOUNT_DELETION_PENDING",
                "Your account is set to be deleted. Tap Keep my account to start a meal plan.");
        }
    }

    private static String normalizeKey(String value) {
        if (!StringUtils.hasText(value)) {
            throw ApiException.badRequest("IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required");
        }
        String normalized = value.trim();
        if (!IDEMPOTENCY_KEY.matcher(normalized).matches()) {
            throw ApiException.badRequest("INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be 8-128 URL-safe characters");
        }
        return normalized;
    }
}
