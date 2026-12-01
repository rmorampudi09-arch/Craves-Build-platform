package in.craves.order.advanced;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeout;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.order.exception.OrderApiException;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import java.time.Duration;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.aspectj.lang.ProceedingJoinPoint;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

class PromotionCheckoutAspectTest {
    @SuppressWarnings("unchecked")
    private final ObjectProvider<PromotionCheckout> on = mock(ObjectProvider.class);
    private final PromotionCheckoutAspect aspect =
        new PromotionCheckoutAspect(on, mock(PlatformTransactionManager.class), mock(JdbcTemplate.class));

    @Test
    void aSecondConcurrentAttemptByTheSameCustomerIsRefusedWithoutWaitingForTheSharedSlot() throws Throwable {
        when(on.getIfAvailable()).thenReturn(mock(PromotionCheckout.class));
        var customer = new CravesPrincipal(UUID.randomUUID(), "", Set.of("CUSTOMER"));
        var request = new CheckoutRequest(null, "note", null, null, new ObjectMapper().readTree("{}"));
        var second = mock(ProceedingJoinPoint.class);
        when(second.getArgs()).thenReturn(new Object[] {customer, request});
        var first = mock(ProceedingJoinPoint.class);
        when(first.getArgs()).thenReturn(new Object[] {customer, request});
        // The first attempt is still inside its checkout when the same customer's second one arrives.
        var refusal = new AtomicReference<String>();
        when(first.proceed()).thenAnswer(running -> {
            refusal.set(assertTimeout(Duration.ofSeconds(1),
                () -> assertThrows(OrderApiException.class, () -> aspect.checkout(second)).code()));
            return null;
        });

        aspect.checkout(first);
        assertEquals("PROMOTIONS_BUSY", refusal.get());
        // The finished attempt left the gate: the customer's next one is let in.
        refusal.set(null);
        aspect.checkout(first);
        assertEquals("PROMOTIONS_BUSY", refusal.get());
    }
}
