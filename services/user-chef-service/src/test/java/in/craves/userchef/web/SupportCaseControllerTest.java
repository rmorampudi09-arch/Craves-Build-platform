package in.craves.userchef.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.userchef.exception.ApiException;
import in.craves.userchef.security.CurrentUser;
import in.craves.userchef.service.SupportCaseService;
import in.craves.userchef.supportchat.SupportChatLimiter;
import in.craves.userchef.supportchat.SupportOrderClient;
import in.craves.userchef.web.SupportCaseDtos.CreateSupportCaseRequest;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SupportCaseControllerTest {
    private static CurrentUser customer() {
        return new CurrentUser(UUID.randomUUID(), null, null, List.of("CUSTOMER"));
    }

    @Test
    void casesAndMessagesSentDirectlyShareTheChatsPerUserCap() {
        SupportCaseService service = mock(SupportCaseService.class);
        SupportCaseController controller = new SupportCaseController(service, new SupportChatLimiter(), mock(SupportOrderClient.class));
        // Admitted calls reach the service, which refuses these empty requests.
        ApiException empty = ApiException.badRequest("SUPPORT_CASE_REQUIRED", "Support case request is required");
        when(service.create(any(), any())).thenThrow(empty);
        when(service.addRequesterMessage(any(), any(), any())).thenThrow(empty);
        CurrentUser user = customer();
        // The chat's burst cap is 6 a minute.
        for (int i = 0; i < 3; i++) {
            assertThrows(ApiException.class, () -> controller.create(user, null, null));
            assertThrows(ApiException.class, () -> controller.addMessage(user, UUID.randomUUID(), null));
        }

        SupportChatLimiter.Limited limited = assertThrows(SupportChatLimiter.Limited.class, () -> controller.create(user, null, null));
        assertThrows(SupportChatLimiter.Limited.class, () -> controller.addMessage(user, UUID.randomUUID(), null));

        assertEquals(429, controller.rateLimited(limited).getStatusCode().value());
        verify(service, times(3)).create(any(), any());
        verify(service, times(3)).addRequesterMessage(any(), any(), any());
        assertThrows(ApiException.class, () -> controller.create(customer(), null, null), "another user has their own budget");
    }

    @Test
    void aCaseAboutSomebodyElsesOrderIsRefusedAsNotFound() {
        SupportCaseService service = mock(SupportCaseService.class);
        SupportOrderClient orders = mock(SupportOrderClient.class);
        SupportCaseController controller = new SupportCaseController(service, new SupportChatLimiter(), orders);
        CurrentUser user = customer();
        UUID mine = UUID.randomUUID();
        // order-service answers with the caller's own token: null means not theirs.
        when(orders.order("Bearer token", false, mine)).thenReturn(new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode());

        ApiException refused = assertThrows(ApiException.class, () -> controller.create(
            user, "Bearer token", new CreateSupportCaseRequest(null, UUID.randomUUID(), "Refund", "Refund this order")));
        assertEquals(404, refused.getStatus());
        verify(service, never()).create(any(), any());

        var own = new CreateSupportCaseRequest(null, mine, "Late", "My order is late");
        when(service.create(user, own)).thenThrow(new IllegalStateException("reached the service"));
        assertThrows(IllegalStateException.class, () -> controller.create(user, "Bearer token", own));
    }

    @Test
    void aCaseIsStillTakenWhenTheOrderLookupIsDown() {
        SupportCaseService service = mock(SupportCaseService.class);
        SupportOrderClient orders = mock(SupportOrderClient.class);
        SupportCaseController controller = new SupportCaseController(service, new SupportChatLimiter(), orders);
        CurrentUser user = customer();
        UUID order = UUID.randomUUID();
        when(orders.order("Bearer token", false, order)).thenThrow(new ApiException(503, "ORDER_LOOKUP_UNAVAILABLE", "down"));
        var request = new CreateSupportCaseRequest(null, order, "Late", "My order is late");
        when(service.create(user, request)).thenThrow(new IllegalStateException("reached the service"));

        assertThrows(IllegalStateException.class, () -> controller.create(user, "Bearer token", request));
    }
}
