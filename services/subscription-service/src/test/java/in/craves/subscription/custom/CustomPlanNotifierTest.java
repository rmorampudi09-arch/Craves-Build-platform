package in.craves.subscription.custom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.client.RestClient;

class CustomPlanNotifierTest {
    private static final String BASE = "http://notify.test";
    private static final String URL = BASE + "/internal/v1/notifications";
    private static final UUID REQUEST = UUID.randomUUID();
    private static final UUID USER = UUID.randomUUID();

    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    private final CustomPlanProperties properties = new CustomPlanProperties();

    private CustomPlanNotifier notifier(String baseUrl, String key) {
        return new CustomPlanNotifier(builder, baseUrl, key, properties, Runnable::run);
    }

    @Test
    void sendsAnInAppNoticeWithTheInternalKey() {
        properties.setChefAnswerHours(12);
        server.expect(requestTo(URL))
            .andExpect(method(HttpMethod.POST))
            .andExpect(header("X-Craves-Internal-Key", "k-1"))
            .andExpect(jsonPath("$.channel").value("IN_APP"))
            .andExpect(jsonPath("$.eventType").value("PLAN_REQUEST_NEW"))
            .andExpect(jsonPath("$.userRole").value("CHEF"))
            .andExpect(jsonPath("$.sourceService").value("subscription-service"))
            .andExpect(jsonPath("$.targetType").value("PLAN_REQUEST"))
            .andExpect(jsonPath("$.targetId").value(REQUEST.toString()))
            .andExpect(jsonPath("$.priority").value(3))
            .andExpect(jsonPath("$.body").value("Asha asks you to cook 2 meals a week. Answer within 12 hours."))
            .andRespond(withSuccess());

        notifier(BASE, "k-1").newRequest(REQUEST, USER, "Asha", 2);

        server.verify();
    }

    @Test
    void noticeFailureDoesNotFailTheAction() {
        server.expect(requestTo(URL)).andRespond(withServerError());

        assertThatCode(() -> notifier(BASE, "k-1").readyToPay(REQUEST, USER)).doesNotThrowAnyException();

        server.verify();
    }

    @Test
    void emptyBaseUrlSendsNothing() {
        notifier("", "k-1").readyToPay(REQUEST, USER);
        notifier(BASE, "").readyToPay(REQUEST, USER);

        server.verify();
    }

    @Test
    void closedNoticesToEachRecipientHaveTheirOwnKey() {
        server.expect(requestTo(URL)).andExpect(jsonPath("$.requestKey").value("plan-PLAN_REQUEST_CLOSED-" + REQUEST + "-" + USER))
            .andExpect(jsonPath("$.body").value("You cancelled this request.")).andRespond(withSuccess());

        notifier(BASE, "k-1").requestClosed(REQUEST, USER, "CUSTOMER", "CUSTOMER_CANCELLED");

        server.verify();
    }

    @Test
    void aHungNotificationServiceDoesNotDelayTheCaller() {
        java.util.List<Runnable> queued = new java.util.ArrayList<>();
        new CustomPlanNotifier(builder, BASE, "k-1", properties, queued::add).readyToPay(REQUEST, USER);

        assertThat(queued).hasSize(1); // handed off, not run on the caller's thread
        server.verify();
    }

    @Test
    void aFullQueueDropsTheNoticeWithoutFailing() {
        CustomPlanNotifier n = new CustomPlanNotifier(builder, BASE, "k-1", properties, task -> {
            throw new java.util.concurrent.RejectedExecutionException("full");
        });

        assertThatCode(() -> n.readyToPay(REQUEST, USER)).doesNotThrowAnyException();
        server.verify();
    }

    @Test
    void sendsOnlyAfterCommitWhenATransactionIsActive() {
        CustomPlanNotifier n = notifier(BASE, "k-1");
        server.expect(requestTo(URL)).andRespond(withSuccess());
        TransactionSynchronizationManager.initSynchronization();
        try {
            n.readyToPay(REQUEST, USER);
            assertThatThrownBy(server::verify).isInstanceOf(AssertionError.class); // nothing sent yet
            TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
        server.verify();

        // rolled back: the synchronization completes without afterCommit, so nothing is sent
        server.reset();
        TransactionSynchronizationManager.initSynchronization();
        try {
            n.readyToPay(REQUEST, USER);
            assertThat(TransactionSynchronizationManager.getSynchronizations()).hasSize(1);
            TransactionSynchronizationManager.getSynchronizations()
                .forEach(s -> s.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
        server.verify();
    }

    @Test
    void replacementNoticeHasItsOwnKey() {
        UUID meal = UUID.randomUUID();
        server.expect(requestTo(URL)).andExpect(jsonPath("$.requestKey").value("plan-PLAN_REQUEST_NEW-" + REQUEST + "-" + USER))
            .andRespond(withSuccess());
        server.expect(requestTo(URL))
            .andExpect(jsonPath("$.requestKey").value("plan-PLAN_REQUEST_NEW-" + REQUEST + "-" + USER + "-" + meal))
            .andExpect(jsonPath("$.eventType").value("PLAN_REQUEST_NEW"))
            .andExpect(jsonPath("$.body").value("Asha asks you to cook 2 meals a week. Answer within 24 hours."))
            .andRespond(withSuccess());

        CustomPlanNotifier n = notifier(BASE, "k-1");
        n.newRequest(REQUEST, USER, "Asha", 1);
        n.newRequestForReplacement(REQUEST, USER, meal, "Asha", 2);

        server.verify();
    }

    @Test
    void answerNeededAsksTheChefWithTheConfiguredHours() {
        properties.setChefAnswerHours(12);
        UUID meal = UUID.randomUUID();
        server.expect(requestTo(URL))
            .andExpect(jsonPath("$.eventType").value("PLAN_REQUEST_ANSWER_NEEDED"))
            .andExpect(jsonPath("$.templateCode").value("PLAN_REQUEST_ANSWER_NEEDED_IN_APP"))
            .andExpect(jsonPath("$.userId").value(USER.toString()))
            .andExpect(jsonPath("$.userRole").value("CHEF"))
            .andExpect(jsonPath("$.title").value("Your answer is needed"))
            .andExpect(jsonPath("$.body").value(
                "A meal in Asha's plan request is waiting for your answer. Answer within 12 hours."))
            .andExpect(jsonPath("$.requestKey").value(org.hamcrest.Matchers.matchesPattern(
                "plan-PLAN_REQUEST_ANSWER_NEEDED-" + REQUEST + "-" + meal + "-[0-9]+")))
            .andRespond(withSuccess());

        notifier(BASE, "k-1").answerNeeded(REQUEST, USER, meal, "Asha");

        server.verify();
    }
}
