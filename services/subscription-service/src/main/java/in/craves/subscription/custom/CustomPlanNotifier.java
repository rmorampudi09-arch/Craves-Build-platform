package in.craves.subscription.custom;

import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

/**
 * In-app notices for custom plan requests. A notice goes out only after the surrounding transaction commits,
 * and a failing notification service never fails or rolls back the caller. Logs carry ids only, never names or texts.
 */
@Component
public class CustomPlanNotifier {
    private static final Logger log = LoggerFactory.getLogger(CustomPlanNotifier.class);
    private static final String ACCESS_HEADER = "X-Craves-" + "Internal-Key";

    private final RestClient client;
    private final CustomPlanProperties properties;
    private final Executor executor;
    private final ExecutorService owned;

    @Autowired
    public CustomPlanNotifier(RestClient.Builder builder,
                              @Value("${craves.notification.base-url:}") String baseUrl,
                              @Value("${craves.notification.access-value:}") String accessValue,
                              CustomPlanProperties properties) {
        this(shortTimeouts(builder), baseUrl, accessValue, properties, newExecutor());
    }

    /** Tests pass a same-thread executor; the builder is used as given. */
    CustomPlanNotifier(RestClient.Builder builder, String baseUrl, String accessValue, CustomPlanProperties properties,
                       Executor executor) {
        this.properties = properties;
        this.executor = executor;
        this.owned = executor instanceof ExecutorService e ? e : null;
        this.client = StringUtils.hasText(baseUrl) && StringUtils.hasText(accessValue)
            ? builder.baseUrl(baseUrl).defaultHeader(ACCESS_HEADER, accessValue).build()
            : null;
        if (client == null && properties.isEnabled()) {
            log.warn("custom plan notices are not configured; no notices will be sent");
        }
    }

    private static RestClient.Builder shortTimeouts(RestClient.Builder builder) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(2));
        factory.setReadTimeout(Duration.ofSeconds(5));
        return builder.requestFactory(factory);
    }

    private static ExecutorService newExecutor() {
        AtomicInteger n = new AtomicInteger();
        return new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(200), task -> {
            Thread t = new Thread(task, "custom-plan-notice-" + n.incrementAndGet());
            t.setDaemon(true);
            return t;
        });
    }

    @PreDestroy
    void shutdown() {
        if (owned != null) {
            owned.shutdown();
        }
    }

    public void newRequest(UUID requestId, UUID chef, String firstName, int mealCount) {
        newRequest(requestId, chef, chef.toString(), firstName, mealCount);
    }

    /** A replacement meal has its own key, so a chef already in the request is still told. */
    public void newRequestForReplacement(UUID requestId, UUID chef, UUID mealId, String firstName, int mealCount) {
        newRequest(requestId, chef, chef + "-" + mealId, firstName, mealCount);
    }

    private void newRequest(UUID requestId, UUID chef, String keyPart, String firstName, int mealCount) {
        send(requestId, "PLAN_REQUEST_NEW", chef, "CHEF", keyPart, "New plan request",
            firstName + " asks you to cook " + mealCount + (mealCount == 1 ? " meal" : " meals") + " a week. Answer within "
                + properties.getChefAnswerHours() + " hours.");
    }

    /** The chef's clock on a meal restarted. The new deadline is in the key so a later restart is not dropped as a duplicate. */
    public void answerNeeded(UUID requestId, UUID chef, UUID mealId, String customerFirstName) {
        // same clock and hours as the caller's new answer-by; only used to make the key unique per restart
        long deadline = Instant.now().plusSeconds(3600L * properties.getChefAnswerHours()).getEpochSecond();
        send(requestId, "PLAN_REQUEST_ANSWER_NEEDED", chef, "CHEF", mealId + "-" + deadline, "Your answer is needed",
            "A meal in " + customerFirstName + "'s plan request is waiting for your answer. Answer within "
                + properties.getChefAnswerHours() + " hours.");
    }

    public void mealAccepted(UUID requestId, UUID customer, UUID mealId, String kitchenName) {
        send(requestId, "PLAN_REQUEST_MEAL_ACCEPTED", customer, "CUSTOMER", mealId.toString(), "A chef accepted",
            kitchenName + " accepted their meal in your plan.");
    }

    public void needsYourAnswer(UUID requestId, UUID customer, UUID mealId, String kitchenName) {
        send(requestId, "PLAN_REQUEST_NEEDS_ANSWER", customer, "CUSTOMER", mealId.toString(), "A chef needs your answer",
            kitchenName + " suggests a change to your plan. Answer within " + properties.getCustomerAnswerHours() + " hours.");
    }

    public void chefSaidNo(UUID requestId, UUID customer, UUID mealId, String kitchenName) {
        send(requestId, "PLAN_REQUEST_MEAL_REJECTED", customer, "CUSTOMER", mealId.toString(), "A chef cannot take a meal",
            kitchenName + " said no. Pick another chef within " + properties.getCustomerAnswerHours()
                + " hours or the request ends.");
    }

    public void swapQuestion(UUID requestId, UUID chef, UUID suggestionId, String firstName) {
        send(requestId, "PLAN_REQUEST_SWAP_QUESTION", chef, "CHEF", suggestionId.toString(), "Swap question",
            firstName + " asks if you can cook on another day. Answer within " + properties.getChefAnswerHours() + " hours.");
    }

    public void readyToPay(UUID requestId, UUID customer) {
        send(requestId, "PLAN_REQUEST_READY_TO_PAY", customer, "CUSTOMER", "", "All chefs accepted",
            "Your plan is ready. Pick a start date and pay within " + properties.getPayHours() + " hours.");
    }

    /** One call per recipient; the recipient id is part of the key so none is dropped as a duplicate. */
    public void requestClosed(UUID requestId, UUID recipient, String role, String closeReason) {
        boolean customer = "CUSTOMER".equals(role);
        String body = switch (closeReason == null ? "" : closeReason) {
            case "CHEF_REJECTED" -> "A chef could not take a meal, so this request ended.";
            case "CUSTOMER_CANCELLED" -> customer ? "You cancelled this request." : "The customer cancelled this request.";
            case "CUSTOMER_TIMEOUT" -> "This request ended because an answer was not given in time.";
            case "PAYMENT_TIMEOUT" -> "This request ended because it was not paid in time.";
            default -> "This request ended.";
        };
        send(requestId, "PLAN_REQUEST_CLOSED", recipient, role, recipient.toString(), "Plan request ended", body);
    }

    private void send(UUID requestId, String eventType, UUID userId, String role, String keyPart, String title, String body) {
        if (client == null) {
            log.debug("Plan request notices are not configured; skipping {} for request {}", eventType, requestId);
            return;
        }
        Runnable post = () -> {
            try {
                executor.execute(() -> post(requestId, eventType, userId, role, keyPart, title, body));
            } catch (RejectedExecutionException e) {
                log.warn("Plan request notice dropped, queue full: request {} event {}", requestId, eventType);
            }
        };
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    post.run();
                }
            });
        } else {
            post.run();
        }
    }

    private void post(UUID requestId, String eventType, UUID userId, String role, String keyPart, String title, String body) {
        try {
            client.post()
                .uri("/internal/v1/notifications")
                .contentType(MediaType.APPLICATION_JSON)
                .body(new Notice("plan-" + eventType + "-" + requestId + (keyPart.isEmpty() ? "" : "-" + keyPart),
                    "subscription-service", eventType, userId, role, "IN_APP", eventType + "_IN_APP", null, title, body,
                    "PLAN_REQUEST", requestId, Map.of("requestId", requestId.toString()), 3))
                .retrieve()
                .toBodilessEntity();
        } catch (RestClientResponseException e) {
            // status only: the response body may echo the notice text
            log.warn("Plan request notice failed for request {} event {}: HTTP {}", requestId, eventType, e.getStatusCode().value());
        } catch (Exception e) {
            log.warn("Plan request notice failed for request {} event {}: {}", requestId, eventType, e.toString());
        }
    }

    private record Notice(String requestKey, String sourceService, String eventType, UUID userId, String userRole,
                          String channel, String templateCode, String address, String title, String body,
                          String targetType, UUID targetId, Map<String, Object> payload, Integer priority) {
    }
}
