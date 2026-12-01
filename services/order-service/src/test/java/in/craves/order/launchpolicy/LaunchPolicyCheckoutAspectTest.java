package in.craves.order.launchpolicy;

import static org.assertj.core.api.Assertions.assertThat;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.order.exception.OrderApiException;
import in.craves.order.launchpolicy.LaunchPolicyModels.LaunchPolicyResponse;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.CatalogClient;
import in.craves.order.service.CustomerAddressClient;
import in.craves.order.service.CustomerAddressClient.CustomerAddress;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import in.craves.order.web.ApiDtos.CheckoutResponse;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.aspectj.lang.ProceedingJoinPoint;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

class LaunchPolicyCheckoutAspectTest {
    @Test
    void returnsZeroForSamePoint() {
        assertThat(LaunchPolicyCheckoutAspect.haversineMeters(17.3850, 78.4867, 17.3850, 78.4867))
            .isEqualTo(0.0d);
    }

    @Test
    void calculatesHyderabadDistanceInMeters() {
        double meters = LaunchPolicyCheckoutAspect.haversineMeters(17.3850, 78.4867, 17.4375, 78.4483);
        assertThat(meters).isBetween(6_000.0d, 9_000.0d);
    }

    @Test
    void checkoutThatStoredLessThanTheMinimumIsRolledBack() throws Throwable {
        var policies = mock(LaunchPolicyService.class);
        when(policies.requireActive()).thenReturn(new LaunchPolicyResponse(
            null, "Test", new BigDecimal("100.00"), 5000, 0, 60, "INR", true, null, Instant.now(), Instant.now()));
        var jdbc = mock(JdbcTemplate.class);
        var addresses = mock(CustomerAddressClient.class);
        var manager = mock(PlatformTransactionManager.class);
        var customer = new CravesPrincipal(UUID.randomUUID(), "", Set.of("CUSTOMER"));
        var address = UUID.randomUUID();
        // The cart was above the minimum when the aspect looked at it.
        when(jdbc.queryForObject(anyString(), eq(BigDecimal.class), any(Object[].class))).thenReturn(new BigDecimal("369.00"));
        when(addresses.getActiveOwnedAddress(customer.identityId(), address)).thenReturn(new CustomerAddress(
            address, customer.identityId(), "Home", "Test", "9000000001", "Test dropoff", null, null, "Test area",
            "Hyderabad", "Telangana", "500001", new BigDecimal("17.41"), new BigDecimal("78.41"), true, true,
            Instant.now(), Instant.now()));
        var call = mock(ProceedingJoinPoint.class);
        when(call.proceed()).thenReturn(new CheckoutResponse(
            UUID.randomUUID(), customer.identityId(), null, "INR", new BigDecimal("50.00"), null, null, null, null,
            null, address, null, List.of(), Instant.now()));
        var aspect = new LaunchPolicyCheckoutAspect(policies, jdbc, addresses, mock(CatalogClient.class), manager);

        assertThatThrownBy(() -> aspect.enforce(call, customer, new CheckoutRequest(address, "note")))
            .isInstanceOf(OrderApiException.class)
            .hasMessageContaining("minimum order");
        verify(manager).rollback(any());
    }
}
