package in.craves.order.launchpolicy;

import in.craves.order.exception.OrderApiException;
import in.craves.order.launchpolicy.LaunchPolicyModels.LaunchPolicyResponse;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.CatalogClient;
import in.craves.order.service.CatalogClient.CatalogKitchen;
import in.craves.order.service.CustomerAddressClient;
import in.craves.order.service.CustomerAddressClient.CustomerAddress;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import in.craves.order.web.ApiDtos.CheckoutResponse;
import in.craves.order.web.ApiDtos.OrderResponse;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Aspect
@Component
@ConditionalOnProperty(prefix = "craves.launch-policy", name = "enforcement-enabled", havingValue = "true")
public class LaunchPolicyCheckoutAspect {
    private static final double EARTH_RADIUS_METERS = 6_371_000.0d;

    private final LaunchPolicyService launchPolicyService;
    private final JdbcTemplate jdbcTemplate;
    private final CustomerAddressClient customerAddressClient;
    private final CatalogClient catalogClient;
    private final TransactionTemplate tx;

    public LaunchPolicyCheckoutAspect(
        LaunchPolicyService launchPolicyService,
        JdbcTemplate jdbcTemplate,
        CustomerAddressClient customerAddressClient,
        CatalogClient catalogClient,
        PlatformTransactionManager transactionManager
    ) {
        this.launchPolicyService = launchPolicyService;
        this.jdbcTemplate = jdbcTemplate;
        this.customerAddressClient = customerAddressClient;
        this.catalogClient = catalogClient;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @Around("execution(* in.craves.order.service.OrderService.checkout(..)) && args(principal, request)")
    public Object enforce(ProceedingJoinPoint joinPoint, CravesPrincipal principal, CheckoutRequest request) throws Throwable {
        if (principal == null || request == null || request.deliveryAddressId() == null) {
            return joinPoint.proceed();
        }
        LaunchPolicyResponse policy = launchPolicyService.requireActive();
        if (!"INR".equals(policy.currency())) {
            throw OrderApiException.serviceUnavailable(
                "LAUNCH_POLICY_CURRENCY_UNSUPPORTED",
                "Ordering is temporarily unavailable because the active launch policy currency is unsupported."
            );
        }

        BigDecimal subtotal = jdbcTemplate.queryForObject(
            "SELECT COALESCE(SUM(ci.unit_price_snapshot * ci.quantity), 0) " +
                "FROM order_schema.cart c LEFT JOIN order_schema.cart_item ci ON ci.cart_id = c.id " +
                "WHERE c.customer_identity_id = ?",
            BigDecimal.class,
            principal.identityId()
        );
        requireMinimum(policy, subtotal);

        // Asked before the checkout transaction when CheckoutPrefetchAspect is in front; otherwise asked here, as before.
        var prefetch = in.craves.order.service.CheckoutPrefetch.current();
        java.util.function.Supplier<CustomerAddress> askAddress = () -> customerAddressClient.getActiveOwnedAddress(
            principal.identityId(),
            request.deliveryAddressId()
        );
        CustomerAddress dropoff = prefetch == null ? askAddress.get()
            : prefetch.address(principal.identityId(), request.deliveryAddressId(), askAddress);
        requireCoordinates(dropoff.latitude(), dropoff.longitude(), "DELIVERY_ADDRESS_COORDINATES_REQUIRED");

        List<UUID> kitchenIds = jdbcTemplate.query(
            "SELECT DISTINCT ci.kitchen_id FROM order_schema.cart c " +
                "JOIN order_schema.cart_item ci ON ci.cart_id = c.id " +
                "WHERE c.customer_identity_id = ?",
            (rs, rowNum) -> rs.getObject("kitchen_id", UUID.class),
            principal.identityId()
        );
        for (UUID kitchenId : kitchenIds) {
            CatalogKitchen kitchen = prefetch == null ? catalogClient.getKitchen(kitchenId)
                : prefetch.kitchen(kitchenId, () -> catalogClient.getKitchen(kitchenId));
            requireWithinRadius(policy, kitchen.latitude(), kitchen.longitude(), dropoff.latitude(), dropoff.longitude());
        }
        // The checks above read the cart and address before checkout re-reads them; what checkout actually stored is
        // checked again here, inside its transaction, so a concurrent cart or address change is rolled back.
        return tx.execute(status -> {
            CheckoutResponse created;
            try {
                created = (CheckoutResponse) joinPoint.proceed();
            } catch (RuntimeException | Error e) {
                throw e;
            } catch (Throwable e) {
                throw new IllegalStateException("Checkout creation failed", e);
            }
            requireMinimum(policy, created.foodSubtotal());
            for (OrderResponse order : created.orders()) {
                var pickup = order.pickupAddress();
                requireWithinRadius(
                    policy,
                    pickup == null ? null : pickup.latitude(),
                    pickup == null ? null : pickup.longitude(),
                    created.deliveryAddress().latitude(),
                    created.deliveryAddress().longitude()
                );
            }
            return created;
        });
    }

    private static void requireMinimum(LaunchPolicyResponse policy, BigDecimal subtotal) {
        if (subtotal == null || subtotal.compareTo(policy.minimumOrderAmount()) < 0) {
            throw OrderApiException.badRequest(
                "MINIMUM_ORDER_NOT_MET",
                "The cart does not meet the configured minimum order amount."
            );
        }
    }

    private static void requireWithinRadius(
        LaunchPolicyResponse policy,
        BigDecimal kitchenLatitude,
        BigDecimal kitchenLongitude,
        BigDecimal dropoffLatitude,
        BigDecimal dropoffLongitude
    ) {
        requireCoordinates(kitchenLatitude, kitchenLongitude, "KITCHEN_COORDINATES_REQUIRED");
        requireCoordinates(dropoffLatitude, dropoffLongitude, "DELIVERY_ADDRESS_COORDINATES_REQUIRED");
        double distance = haversineMeters(
            kitchenLatitude.doubleValue(),
            kitchenLongitude.doubleValue(),
            dropoffLatitude.doubleValue(),
            dropoffLongitude.doubleValue()
        );
        if (distance > policy.maximumServiceabilityRadiusMeters()) {
            throw OrderApiException.badRequest(
                "DELIVERY_ADDRESS_OUTSIDE_SERVICE_AREA",
                "The selected delivery address is outside the configured launch service area."
            );
        }
    }

    private static void requireCoordinates(BigDecimal latitude, BigDecimal longitude, String code) {
        if (latitude == null || longitude == null) {
            throw OrderApiException.badRequest(code, "Complete coordinates are required for launch serviceability validation.");
        }
    }

    static double haversineMeters(double lat1, double lon1, double lat2, double lon2) {
        double latDistance = Math.toRadians(lat2 - lat1);
        double lonDistance = Math.toRadians(lon2 - lon1);
        double a = Math.sin(latDistance / 2) * Math.sin(latDistance / 2)
            + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
            * Math.sin(lonDistance / 2) * Math.sin(lonDistance / 2);
        return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }
}
