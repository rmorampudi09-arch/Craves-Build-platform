package in.craves.order.delivery;

import in.craves.order.security.CravesPrincipal;
import in.craves.order.web.DeliveryStatusDtos.CourierLocationResponse;
import in.craves.order.web.DeliveryStatusDtos.DeliveryStatusHistoryResponse;
import in.craves.order.web.DeliveryStatusDtos.DeliveryStatusResponse;
import in.craves.order.web.DeliveryStatusDtos.KitchenPinResponse;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class DeliveryStatusQueryService {
    private static final Set<String> RIDER_CARRYING_STATUSES = Set.of("PICKED_UP", "IN_TRANSIT", "AT_DROPOFF");

    // A rider whose phone stopped reporting, or an order that stopped taking delivery events, must not show a pin that looks live.
    private static final Duration COURIER_LOCATION_MAX_AGE = Duration.ofMinutes(5);

    private final JdbcTemplate jdbcTemplate;
    private final DeliveryCodeService deliveryCodes;

    public DeliveryStatusQueryService(JdbcTemplate jdbcTemplate, DeliveryCodeService deliveryCodes) {
        this.jdbcTemplate = jdbcTemplate;
        this.deliveryCodes = deliveryCodes;
    }

    // One connection for the order, history and code reads, which run inside the outer row mapper; without it each
    // request holds two pool connections at once, and a few parallel polls can exhaust a small Hikari pool.
    @Transactional(readOnly = true)
    public DeliveryStatusResponse getForCustomer(CravesPrincipal principal, UUID orderId) {
        if (principal == null || !principal.hasRole("CUSTOMER")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Customer role is required");
        }

        return jdbcTemplate.query(
            """
                SELECT id, delivery_job_id, delivery_provider_id,
                       delivery_status, delivery_tracking_url,
                       delivery_status_observed_at,
                       delivery_courier_latitude, delivery_courier_longitude,
                       delivery_courier_location_observed_at, delivery_route_polyline,
                       kitchen_id, pickup_latitude, pickup_longitude,
                       (SELECT salt FROM order_schema.kitchen_pin_salt) AS kitchen_pin_salt
                FROM order_schema.customer_order
                WHERE id = ? AND customer_identity_id = ?
                """,
            (resultSet, rowNumber) -> mapCurrent(resultSet, history(orderId)),
            orderId,
            principal.identityId()
        ).stream().findFirst().orElseThrow(() -> new ResponseStatusException(
            HttpStatus.NOT_FOUND,
            "Order was not found"
        ));
    }

    private List<DeliveryStatusHistoryResponse> history(UUID orderId) {
        return jdbcTemplate.query(
            """
                SELECT old_status, new_status, tracking_url,
                       observed_at, created_at
                FROM order_schema.order_delivery_status_history
                WHERE order_id = ?
                ORDER BY observed_at ASC, created_at ASC
                LIMIT 100
                """,
            this::mapHistory,
            orderId
        );
    }

    private DeliveryStatusResponse mapCurrent(
        ResultSet resultSet,
        List<DeliveryStatusHistoryResponse> history
    ) throws SQLException {
        UUID orderId = resultSet.getObject("id", UUID.class);
        String providerId = resultSet.getString("delivery_provider_id");
        String status = resultSet.getString("delivery_status");
        boolean onTheWay = status != null && RIDER_CARRYING_STATUSES.contains(status);
        boolean ridingWithRider = onTheWay && DeliveryCodeService.CRAVES_FLEET_PROVIDER_ID.equalsIgnoreCase(providerId);
        // Without a pin nothing says how near the kitchen a position is, so the rider and the road stay hidden too.
        KitchenPrivacy.Point pin = onTheWay ? kitchenPin(resultSet) : null;
        BigDecimal latitude = resultSet.getBigDecimal("delivery_courier_latitude");
        BigDecimal longitude = resultSet.getBigDecimal("delivery_courier_longitude");
        Instant locationAt = instant(resultSet, "delivery_courier_location_observed_at");
        boolean showPosition = ridingWithRider && pin != null && latitude != null && longitude != null && locationAt != null
            && locationAt.isAfter(Instant.now().minus(COURIER_LOCATION_MAX_AGE));
        KitchenPrivacy.Point rider = showPosition
            ? new KitchenPrivacy.Point(latitude.doubleValue(), longitude.doubleValue()) : null;
        if (rider != null && KitchenPrivacy.hidden(pin, rider)) {
            rider = pin;
        }
        return new DeliveryStatusResponse(
            orderId,
            resultSet.getObject("delivery_job_id", UUID.class),
            providerId,
            status,
            resultSet.getString("delivery_tracking_url"),
            instant(resultSet, "delivery_status_observed_at"),
            history,
            deliveryCodes.codeForCustomer(orderId, providerId, status),
            rider == null ? null : new CourierLocationResponse(rider.latitude(), rider.longitude(), locationAt),
            rider == null ? null : KitchenPrivacy.pathOutside(pin, resultSet.getString("delivery_route_polyline")),
            pin == null ? null : new KitchenPinResponse(pin.latitude(), pin.longitude())
        );
    }

    /** Null when the order has no kitchen place, or it was set to 0, 0 because the chef's account was deleted. */
    private static KitchenPrivacy.Point kitchenPin(ResultSet resultSet) throws SQLException {
        BigDecimal latitude = resultSet.getBigDecimal("pickup_latitude");
        BigDecimal longitude = resultSet.getBigDecimal("pickup_longitude");
        if (latitude == null || longitude == null || latitude.signum() == 0 && longitude.signum() == 0) {
            return null;
        }
        return KitchenPrivacy.pin(
            resultSet.getObject("kitchen_id", UUID.class),
            resultSet.getObject("kitchen_pin_salt", UUID.class),
            new KitchenPrivacy.Point(latitude.doubleValue(), longitude.doubleValue()));
    }

    private DeliveryStatusHistoryResponse mapHistory(ResultSet resultSet, int rowNumber)
        throws SQLException {
        return new DeliveryStatusHistoryResponse(
            resultSet.getString("old_status"),
            resultSet.getString("new_status"),
            resultSet.getString("tracking_url"),
            instant(resultSet, "observed_at"),
            instant(resultSet, "created_at")
        );
    }

    private static Instant instant(ResultSet resultSet, String column) throws SQLException {
        Timestamp timestamp = resultSet.getTimestamp(column);
        return timestamp == null ? null : timestamp.toInstant();
    }
}
