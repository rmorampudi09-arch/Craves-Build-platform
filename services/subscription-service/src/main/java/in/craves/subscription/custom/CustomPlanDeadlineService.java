package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.custom.CustomPlanModels.SuggestionRow;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Settles every waiting step of a custom plan request whose deadline has passed. */
@Service
public class CustomPlanDeadlineService {
    private static final Logger log = LoggerFactory.getLogger(CustomPlanDeadlineService.class);
    private static final int BATCH = 50;

    private final CustomPlanRepository repository;
    private final CustomPlanEligibility eligibility;
    private final CustomPlanChefService chefs;
    private final CustomPlanSwapService swaps;
    private final CustomPlanProperties properties;
    private final CustomPlanNotifier notifier;
    private final TransactionTemplate transaction;

    @Autowired
    public CustomPlanDeadlineService(CustomPlanRepository repository, CustomPlanEligibility eligibility,
                                     CustomPlanChefService chefs, CustomPlanSwapService swaps,
                                     CustomPlanProperties properties, CustomPlanNotifier notifier,
                                     PlatformTransactionManager transactions) {
        this(repository, eligibility, chefs, swaps, properties, notifier, new TransactionTemplate(transactions));
    }

    CustomPlanDeadlineService(CustomPlanRepository repository, CustomPlanEligibility eligibility,
                              CustomPlanChefService chefs, CustomPlanSwapService swaps,
                              CustomPlanProperties properties, CustomPlanNotifier notifier, TransactionTemplate transaction) {
        this.repository = repository;
        this.eligibility = eligibility;
        this.chefs = chefs;
        this.swaps = swaps;
        this.properties = properties;
        this.notifier = notifier;
        this.transaction = transaction;
    }

    /** Returns how many things it changed; one failing item is logged and the rest still run. */
    public int settleOverdue(Instant now) {
        int changed = 0;
        for (MealRow m : repository.mealsOfInactiveKitchens(BATCH)) {
            changed += each(m.requestId(), () -> kitchenInactive(m));
        }
        List<MealRow> overdue = repository.overdueMeals(now, BATCH).stream()
            // a silent swap question is a "no" and must run before the target's own clock is judged
            .sorted(Comparator.comparingInt(m -> m.status() == MealStatus.SWAP_ASKED ? 0 : 1)).toList();
        for (MealRow m : overdue) {
            changed += each(m.requestId(), () -> overdueMeal(m, now));
        }
        for (UUID id : repository.overduePayments(now, BATCH)) {
            changed += each(id, () -> overduePayment(id, now));
        }
        return changed;
    }

    private int each(UUID requestId, Supplier<Integer> work) {
        try {
            Integer n = transaction.execute(status -> work.get());
            return n == null ? 0 : n;
        } catch (RuntimeException e) {
            log.warn("Custom plan deadline failed for request {}: {}", requestId, e.toString());
            return 0;
        }
    }

    private int kitchenInactive(MealRow listed) {
        Optional<RequestRow> request = repository.lockRequest(listed.requestId()).filter(r -> r.status() == RequestStatus.WAITING);
        MealRow meal = request.flatMap(r -> repository.findMeal(r.id(), listed.id())).orElse(null);
        if (meal == null || (meal.status() != MealStatus.WAITING_CHEF && meal.status() != MealStatus.ACCEPTED)
            || eligibility.kitchenOf(meal.chefIdentityId()).isPresent()) {
            return 0;
        }
        chefs.chefRejected(request.get(), meal, null, "SYSTEM", "{\"reason\":\"KITCHEN_INACTIVE\"}");
        return 1;
    }

    private int overdueMeal(MealRow listed, Instant now) {
        Optional<RequestRow> locked = repository.lockRequest(listed.requestId()).filter(r -> r.status() == RequestStatus.WAITING);
        MealRow meal = locked.flatMap(r -> repository.findMeal(r.id(), listed.id())).orElse(null);
        if (meal == null || meal.answerBy() == null || meal.answerBy().isAfter(now) || !isWaiting(meal.status())) {
            return 0;
        }
        RequestRow request = locked.get();
        switch (CustomPlanRules.onOverdue(meal)) {
            case CHEF_TIMEOUT -> {
                // the swap's clock rules this meal while another chef is being asked about it
                if (repository.openSwapTargeting(meal.id()).filter(s -> "WAITING_OTHER_CHEF".equals(s.status())).isPresent()) {
                    return 0;
                }
                chefs.chefRejected(request, meal, null, "SYSTEM");
            }
            case CUSTOMER_TIMEOUT -> {
                if (!close(request, RequestStatus.EXPIRED, "CUSTOMER_TIMEOUT", "REQUEST_EXPIRED", meal.id())) {
                    return 0;
                }
            }
            case SWAP_TIMEOUT -> {
                SuggestionRow swap = repository.openSuggestionForMeal(meal.id()).orElse(null);
                if (swap == null) {
                    return 0;
                }
                swaps.declined(request, meal, swap);
                repository.findMeal(request.id(), swap.swapWithMealId())
                    .filter(t -> t.status() == MealStatus.WAITING_CHEF)
                    .ifPresent(t -> {
                        repository.moveMeal(t.id(), MealStatus.WAITING_CHEF, MealStatus.WAITING_CHEF,
                            now.plusSeconds(3600L * properties.getChefAnswerHours()));
                        notifier.answerNeeded(request.id(), t.chefIdentityId(), t.id(), request.customerFirstName());
                    });
            }
            case REPLACEMENT_TIMEOUT -> {
                if (!close(request, RequestStatus.REJECTED, "CHEF_REJECTED", "REQUEST_REJECTED", meal.id())) {
                    return 0;
                }
            }
        }
        return 1;
    }

    private int overduePayment(UUID requestId, Instant now) {
        RequestRow request = repository.lockRequest(requestId).orElse(null);
        if (request == null || request.status() != RequestStatus.READY_TO_PAY || request.payBy() == null || request.payBy().isAfter(now)) {
            return 0;
        }
        return close(request, RequestStatus.EXPIRED, "PAYMENT_TIMEOUT", "REQUEST_EXPIRED", null) ? 1 : 0;
    }

    private boolean close(RequestRow request, RequestStatus to, String reason, String event, UUID mealId) {
        if (!repository.closeRequest(request.id(), to, reason)) {
            return false;
        }
        repository.recordEvent(request.id(), mealId, null, "SYSTEM", event, "{\"reason\":\"" + reason + "\"}");
        notifier.requestClosed(request.id(), request.customerIdentityId(), "CUSTOMER", reason);
        repository.chefsOf(request.id()).forEach(chef -> notifier.requestClosed(request.id(), chef, "CHEF", reason));
        return true;
    }

    private static boolean isWaiting(MealStatus status) {
        return status == MealStatus.WAITING_CHEF || status == MealStatus.SUGGESTED
            || status == MealStatus.SWAP_ASKED || status == MealStatus.REJECTED;
    }
}
