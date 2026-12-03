package in.craves.integration.fleet.trip;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;

/** Offer and Trip of contracts/openapi/rider-v1.yaml. Optional fields are left out when absent. */
public final class FleetTripModels {
    /**
     * The columns offer(...) reads: a trip_offer o joined to its trip t. expires_in_sec is counted by the database clock,
     * so the app never counts down from the phone's clock.
     */
    public static final String OFFER_COLUMNS = """
        o.id, o.trip_id, o.rider_id, o.expires_at, GREATEST(0, ceil(EXTRACT(EPOCH FROM o.expires_at - now())))::bigint AS expires_in_sec,
        o.pay_paise, o.pay_lines::text AS pay_lines, o.pickup_distance_m, o.drop_distance_m, t.kitchen_area, t.drop_area, t.items_count,
        o.reason::text AS reason, o.pickup_minutes, o.drop_minutes, t.kitchen_name, t.kitchen_lat, t.kitchen_lng,
        t.drop_lat, t.drop_lng""";
    private static final TypeReference<List<PayLine>> LINES = new TypeReference<>() { };

    private FleetTripModels() {
    }

    /**
     * expiresInSec is what the app counts down from, never the phone clock; pay and both distances are locked. reason: why
     * this rider got it (Phase 4), absent on offers from before it and on ops-assigned trips. App 1.3.3 (REDESIGN.md):
     * kitchenName and pickupMinutes (the model's, when it ran) for the offer as drawn, kitchenAt and customerAreaAt for
     * its map preview. customerAreaAt is the centre of the customer's area, never the door.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Offer(String offerId, String tripId, Instant expiresAt, long expiresInSec, long payPaise, int pickupDistanceM,
                        int dropDistanceM, String kitchenArea, String customerLocality, int estMinutes, Integer itemsCount,
                        List<PayLine> payLines, OfferReason reason, String kitchenName, Integer pickupMinutes, Point kitchenAt,
                        Point customerAreaAt) {
    }

    public record Point(double lat, double lng) {
    }

    /**
     * shortcut: the area's centre is the drop rounded to a 0.005° cell (about 500 m), since localities have no polygon yet;
     * upgrade to the locality's centroid when the slot clusters (R-07) or a locality table carry one.
     */
    static Point areaCentre(double lat, double lng) {
        return new Point(Math.round(lat / 0.005) * 0.005, Math.round(lng / 0.005) * 0.005);
    }

    /**
     * Why an offer went to its rider (Phase 4, docs/riders/DISPATCH.md), the rider's own numbers only. rule NEAREST: the
     * place-th nearest of riders free riders; SOONEST (Phase 5): the place-th soonest at the kitchen by the travel-time model,
     * where the dispatch policy ranks by it; FAIR: within bandM of the nearest (bandRiders riders), the rider's earnings per
     * online hour today and minutes free decided the order. atOnce riders saw it together, in round round. homeNearerM
     * (Phase 5): the rider is heading home, and the drop leaves them this many metres nearer home. bandMinutes (Phase 5, FAIR
     * only): riders were ranked by travel time, so the band was counted in minutes, bandM at 20 km/h.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record OfferReason(String rule, int place, int riders, int atOnce, int round, Integer bandM, Integer bandRiders,
                              Long earnedPerHourPaise, Integer freeMinutes, Integer homeNearerM, Double bandMinutes) {
        /** Before Phase 5: nobody heading home, ranked by distance. */
        public OfferReason(String rule, int place, int riders, int atOnce, int round, Integer bandM, Integer bandRiders,
                           Long earnedPerHourPaise, Integer freeMinutes) {
            this(rule, place, riders, atOnce, round, bandM, bandRiders, earnedPerHourPaise, freeMinutes, null, null);
        }

        /** The same reason with atOnce the riders asked together, which the cost guard can make fewer than the policy's. */
        public OfferReason together(int count) {
            return new OfferReason(rule, place, riders, count, round, bandM, bandRiders, earnedPerHourPaise, freeMinutes, homeNearerM,
                bandMinutes);
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Kitchen(String area, String address, String landmark, double lat, double lng, String kitchenName, String chefPhone) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Customer(String area, String address, String landmark, double lat, double lng, String firstName, String phone) {
    }

    /** Never carries the customer's promised time. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    /**
     * App 1.3.3 (REDESIGN.md, R-05): rateCardVersion, offerPayPaise (the locked pay the offer showed), both offer distances
     * and the picked-up and finished times, for the trip and trip-complete screens as drawn. Each is left out when unknown.
     * App 1.4.4: opsCheckSince, since when Craves decides (or decided) this delivery at the door (FleetTripService.doorCheck).
     */
    public record Trip(String tripId, int version, String step, String orderCode, int itemsCount, long payPaise, Kitchen kitchen,
                       Customer customer, Instant arrivedKitchenAt, long waitFreeSeconds, long unreachableWaitSeconds,
                       Long waitPayPerMinutePaise, String cancelReason, List<PayLine> payLines, boolean sealed, Instant chefReadyAt,
                       String rateCardVersion, Long offerPayPaise, Integer pickupDistanceM, Integer dropDistanceM, Instant pickedUpAt,
                       Instant finishedAt, Instant opsCheckSince) {
    }

    /**
     * The one mapping of an offer for the rider: /locations, the offer push and anything else that shows one read a row
     * with OFFER_COLUMNS. trip_offer.pay_lines holds the locked lines; itemsCount is left out while the count is unknown.
     */
    public static Offer offer(ResultSet row, ObjectMapper json) throws SQLException {
        int pickup = row.getInt("pickup_distance_m");
        int drop = row.getInt("drop_distance_m");
        int items = row.getInt("items_count");
        List<PayLine> lines;
        try {
            lines = json.readValue(row.getString("pay_lines"), LINES);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("trip_offer.pay_lines must be [{component, label, amountPaise}]", exception);
        }
        String reason = row.getString("reason");
        Double pickupMinutes = minutes(row, "pickup_minutes");
        try {
            return new Offer(row.getString("id"), row.getString("trip_id"), row.getTimestamp("expires_at").toInstant(),
                row.getLong("expires_in_sec"), row.getLong("pay_paise"), pickup, drop, row.getString("kitchen_area"),
                row.getString("drop_area"), estMinutes(pickup, drop, pickupMinutes, minutes(row, "drop_minutes")),
                items > 0 ? items : null, lines,
                reason == null ? null : json.readValue(reason, OfferReason.class),
                row.getString("kitchen_name"), pickupMinutes == null ? null : (int) Math.ceil(pickupMinutes),
                new Point(row.getDouble("kitchen_lat"), row.getDouble("kitchen_lng")),
                areaCentre(row.getDouble("drop_lat"), row.getDouble("drop_lng")));
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("trip_offer.reason must be an OfferReason", exception);
        }
    }

    /** About 20 km/h on a two-wheeler plus 5 minutes at the kitchen and the door: the rider's own time, not the customer's promise. */
    public static int estMinutes(int pickupDistanceM, int dropDistanceM) {
        return (int) Math.ceil((pickupDistanceM + dropDistanceM) / 333.0) + 5;
    }

    /**
     * The travel-time model's two legs (CRAVES_FLEET_ETA_MODE live; ml/fleet-eta) plus the same 5 minutes, when it predicted
     * them for the offer; else estMinutes' 20 km/h rule.
     */
    public static int estMinutes(int pickupDistanceM, int dropDistanceM, Double pickupMinutes, Double dropMinutes) {
        return pickupMinutes != null && dropMinutes != null ? (int) Math.ceil(pickupMinutes + dropMinutes) + 5
            : estMinutes(pickupDistanceM, dropDistanceM);
    }

    private static Double minutes(ResultSet row, String column) throws SQLException {
        return row.getObject(column) instanceof Number n ? n.doubleValue() : null;
    }

    /**
     * The rider-v1 TripStep of a trip state. A trip that never reached the rider (SEARCHING, then handed to a courier) reads
     * CANCELLED, so the app always gets one of the seven steps.
     */
    public static String step(String state) {
        return switch (state) {
            case "ASSIGNED" -> "TO_KITCHEN";
            case "AT_PICKUP" -> "AT_KITCHEN";
            case "PICKED_UP", "AT_DROP", "DELIVERED", "FAILED" -> state;
            default -> "CANCELLED";
        };
    }
}
