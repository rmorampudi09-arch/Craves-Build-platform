package in.craves.integration.fleet.trip;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.integration.delivery.command.DeliveryCommandRepository;
import in.craves.integration.delivery.command.DeliveryCommandWake;
import in.craves.integration.fleet.dispatch.FleetTimers;
import in.craves.integration.fleet.FleetApiException;
import in.craves.integration.fleet.FleetStorage;
import in.craves.integration.fleet.client.DeliveryCodeClient;
import in.craves.integration.fleet.client.RiderPushClient;
import in.craves.integration.fleet.client.RoadDistanceClient;
import in.craves.integration.fleet.engine.FleetEngineFeed;
import in.craves.integration.fleet.pay.FleetPay.Ending;
import in.craves.integration.fleet.rider.FleetRiderModels.RiderFix;
import in.craves.integration.fleet.rider.FleetShiftService;
import in.craves.integration.fleet.trip.FleetTripModels.Customer;
import in.craves.integration.fleet.trip.FleetTripModels.Kitchen;
import in.craves.integration.fleet.trip.FleetTripModels.Trip;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/**
 * Offers and trips for riders (PLAN F9, F9b; rider-v1 /offers and /trips). An accept is decided by one conditional
 * UPDATE: it closes the trip's open fleet stage for a live offer, so of two accepts exactly one wins and an accept after
 * the stage closed is refused. Declining changes nothing but that offer. Steps are idempotent (each key bound to the request
 * it first came with, requestHash) and in order; every paid end stores the final pay lines and publishes FleetTripPayFinalized.
 */
@Service
@ConditionalOnProperty(name = "craves.fleet.enabled", havingValue = "true")
public class FleetTripService {
    private static final TypeReference<List<PayLine>> LINES = new TypeReference<>() { };
    static final String ACTIVE_STATES = "('ASSIGNED', 'AT_PICKUP', 'PICKED_UP', 'AT_DROP')";
    private static final String VIEW = """
        SELECT t.*, o.pay_lines::text AS offer_lines, o.pay_paise AS offer_pay_paise, t.final_pay_lines::text AS final_lines,
               rc.wait_free_minutes, rc.unreachable_wait_minutes, rc.wait_per_minute_paise,
               COALESCE(t.finished_at < now() - INTERVAL '30 minutes', false) AS customer_hidden
        FROM fleet_schema.trip t
        LEFT JOIN fleet_schema.trip_offer o ON o.trip_id = t.id AND o.state = 'ACCEPTED'
        LEFT JOIN fleet_schema.rate_card rc ON rc.version = t.rate_card_version
        """;

    static final int KITCHEN_ZONE_M = 300;
    /** A step tapped offline counts from when it was tapped, at most this long before the request (blueprint A4). */
    static final Duration MAX_STEP_AGE = Duration.ofMinutes(30);
    /** The door wait reads tap ages up to a shift's length; anything older is nonsense from the phone. */
    static final long MAX_DOOR_TAP_AGE_MS = Duration.ofHours(12).toMillis();
    /** An arrival tap older than this (more than the request's own delay) starts the door wait early only with evidence. */
    static final long DOOR_TAP_TOLERANCE_MS = Duration.ofSeconds(60).toMillis();
    /** The tap's own fix speaks for the step when it was taken this close to the tap. */
    static final Duration FIX_NEAR_TAP = Duration.ofMinutes(2);
    /** An earlier arrival needs a real fix this accurate, this close to the kitchen (KITCHEN_ZONE_M) or the drop. */
    static final double EVIDENCE_ACCURACY_M = 100;
    static final int DROP_ZONE_M = 250;
    static final int MAX_PHOTO_BYTES = 10 * 1024 * 1024;
    static final Set<String> FAIL_REASONS = Set.of("CUSTOMER_UNREACHABLE", "WRONG_ADDRESS", "CUSTOMER_REFUSED", "UNSAFE");
    static final String PHOTO_HOLD = "Delivered with a photo. Ops checks the photo before this pay is released.";
    /** The cancel reason riders see when the customer or the chef cancelled the order. */
    public static final String ORDER_CANCELLED = "The order was cancelled.";
    /** SQL true when trip t's order is cancelled: order-service's ORDER_CANCELLED or a refund (DeliveryCommandRepository.CANCELLED_ORDER). */
    public static final String ORDER_IS_CANCELLED = DeliveryCommandRepository.CANCELLED_ORDER.formatted("t.chef_sub_order_id");
    static final String FAILED_HOLD = "Ops checks failed deliveries before this pay is released.";
    public static final String NOT_RECEIVED = "The customer told Craves ops they didn't get the food.";
    public static final String NOT_RECEIVED_HOLD = "The customer says they didn't get the food. Ops checks with you before this pay is released.";
    /** OTP_LOCKED reason for an order order-service has no delivery code for (accepted before codes existed). */
    static final String NO_CODE = "NO_CODE";
    /** Step: the state it needs, the state it leaves the trip in. */
    private static final Map<String, String[]> STEPS = Map.of("arrived-pickup", new String[] {"ASSIGNED", "AT_PICKUP"},
        "food-not-ready", new String[] {"AT_PICKUP", "AT_PICKUP"}, "picked-up", new String[] {"AT_PICKUP", "PICKED_UP"},
        "arrived-drop", new String[] {"PICKED_UP", "AT_DROP"});
    static final String KEY_REUSED = "This step was already sent with different details. Open the trip again.";
    /** A mapper of its own: a stored request's hash must not change when the app's JSON settings do. */
    private static final ObjectMapper CANONICAL = new ObjectMapper();

    private static final Logger LOGGER = LoggerFactory.getLogger(FleetTripService.class);
    private final JdbcTemplate jdbc;
    private final FleetTripPay pay;
    private final FleetStatusBridge bridge;
    private final ObjectMapper json;
    private final DeliveryCodeClient codes;
    private final FleetStorage storage;
    private final TransactionTemplate transaction;
    private final RiderPushClient alerts;

    public FleetTripService(JdbcTemplate jdbc, FleetTripPay pay, FleetStatusBridge bridge, ObjectMapper json, DeliveryCodeClient codes,
                            FleetStorage storage, PlatformTransactionManager transactions, RiderPushClient alerts) {
        this.jdbc = jdbc;
        this.pay = pay;
        this.bridge = bridge;
        this.json = json;
        this.codes = codes;
        this.storage = storage;
        this.transaction = new TransactionTemplate(transactions);
        this.alerts = alerts;
    }

    /** Phase 5: the fleet engine's feed while craves.fleet.engine.mode is shadow or live, else null. */
    private FleetEngineFeed engineFeed;

    @Autowired(required = false)
    public void setEngineFeed(FleetEngineFeed feed) {
        this.engineFeed = feed.on() ? feed : null;
    }

    /** Present with the delivery commands (craves.delivery-command.enabled): a decline starts the next round at once. */
    private DeliveryCommandWake commandWake;

    @Autowired(required = false)
    public void setCommandWake(DeliveryCommandWake wake) {
        this.commandWake = wake;
    }

    /** CRAVES_FLEET_TIMERS: a rider whose trip ended is free, so the orders waiting near them look now (off: nothing). */
    private FleetTimers timers;

    @Autowired(required = false)
    public void setTimers(FleetTimers timers) {
        this.timers = timers;
    }

    private void riderFree(UUID tripId) {
        if (timers != null) {
            timers.afterTrip(tripId);
        }
    }

    /**
     * 200 with the trip for the winner; 409 OFFER_TAKEN for a lost race; 409 ORDER_CANCELLED once the order is cancelled;
     * 410 OFFER_EXPIRED; a repeat by the winner gets the trip.
     */
    @Transactional
    public Trip accept(UUID identityId, UUID offerId, String idempotencyKey) {
        Rider rider = activeRider(identityId);
        // One writer per rider (FleetDispatcher.insertOffers takes the same lock): an offer for another order waits for this
        // accept to commit, then finds the rider busy, instead of ringing on a phone that can no longer take it.
        jdbc.queryForList("SELECT id FROM fleet_schema.rider WHERE id = ? FOR NO KEY UPDATE", rider.id());
        // The one decisive statement: it closes the order's open fleet stage, only for a live offer of this rider, still on
        // shift, and an order still going. A second accept waits on the same stage row, then finds it closed. The stage's
        // deadline makes a late accept fail here too.
        List<UUID> won = jdbc.queryForList("""
            UPDATE fleet_schema.trip_stage s SET state = 'CLOSED', outcome = 'ACCEPTED', closed_at = now()
            FROM fleet_schema.trip_offer o JOIN fleet_schema.trip t ON t.id = o.trip_id
            WHERE o.id = ? AND o.rider_id = ? AND o.state = 'ACTIVE' AND o.expires_at > now()
              AND s.trip_id = o.trip_id AND s.provider = 'CRAVES_FLEET' AND s.state = 'OPEN' AND s.deadline_at > now()
              AND\s""" + FleetShiftService.ON_SHIFT.formatted("o.rider_id") + " AND NOT " + ORDER_IS_CANCELLED + " RETURNING s.trip_id",
            UUID.class, offerId, rider.id());
        if (won.isEmpty()) {
            return notWon(offerId, rider);
        }
        UUID tripId = won.get(0);
        if (jdbc.update("UPDATE fleet_schema.trip_offer SET state = 'ACCEPTED', decided_at = now() WHERE id = ? AND state = 'ACTIVE'", offerId) != 1) {
            throw expired(); // rolls the stage back open
        }
        // An offer already out of time ran out; it did not lose to this one (the 5 s tick may not have marked it yet).
        jdbc.update("UPDATE fleet_schema.trip_offer SET state = CASE WHEN expires_at <= now() THEN 'EXPIRED' ELSE 'LOST' END, "
            + "decided_at = now() WHERE trip_id = ? AND id <> ? AND state = 'ACTIVE'", tripId, offerId);
        try {
            if (jdbc.update("""
                UPDATE fleet_schema.trip t SET state = 'ASSIGNED', rider_id = o.rider_id, pickup_distance_m = o.pickup_distance_m,
                  drop_distance_m = o.drop_distance_m, rate_card_version = o.rate_card_version, pay_paise = o.pay_paise, accepted_at = now(),
                  pickup_minutes = o.pickup_minutes,
                  version = t.version + 1, updated_at = now()
                FROM fleet_schema.trip_offer o
                WHERE o.id = ? AND t.id = o.trip_id AND t.state = 'SEARCHING' AND t.provider = 'CRAVES_FLEET'""", offerId) != 1) {
                throw taken();
            }
        } catch (DuplicateKeyException activeTrip) {
            throw FleetApiException.conflict("TRIP_IN_PROGRESS", "Finish your current trip before you take another order.");
        }
        event(tripId, "ACCEPTED", rider.id(), idempotencyKey, requestHash("/offers/" + offerId + "/accept"),
            Map.of("offerId", offerId.toString()));
        if (!bridge.assigned(tripId)) {
            throw taken();
        }
        // On a trip now: the engine hears it at once, not with the rider's next /locations call.
        if (engineFeed != null) {
            engineFeed.refresh(rider.id());
        }
        return view(tripId);
    }

    /** Free, no reason needed, and nothing but this offer changes; repeating it is harmless. */
    @Transactional
    public void decline(UUID identityId, UUID offerId) {
        Rider rider = rider(identityId);
        boolean declined = jdbc.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE id = ? "
            + "AND rider_id = ? AND state = 'ACTIVE'", offerId, rider.id()) == 1;
        if (!declined && !Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM fleet_schema.trip_offer WHERE id = ? "
            + "AND rider_id = ?)", Boolean.class, offerId, rider.id()))) {
            throw offerNotFound();
        }
        // Free again at once for the next order, in the engine too (a decline costs the rider nothing).
        if (engineFeed != null) {
            engineFeed.refresh(rider.id());
        }
        // The order's next rider hears now, not at its next check a few seconds later (R16 5c).
        if (declined && commandWake != null) {
            commandWake.afterDecline(offerId);
        }
    }

    /** The rider's trip in progress, if any (GET /trips/active). */
    @Transactional(readOnly = true)
    public Optional<Trip> active(UUID identityId) {
        Rider rider = rider(identityId);
        return jdbc.query(VIEW + "WHERE t.rider_id = ? AND t.state IN " + ACTIVE_STATES, (row, n) -> trip(row), rider.id()).stream().findFirst();
    }

    /**
     * arrived-pickup, food-not-ready, picked-up, arrived-drop. Idempotent: a repeated key, or a step the trip already took,
     * returns the trip. Out of order is 409 STEP_CONFLICT. The free wait starts at the later of a real arrival inside the
     * kitchen zone (a fresh non-mock fix within 300 m) and the chef's ready time, and stops at pickup.
     */
    @Transactional
    public Trip step(UUID identityId, UUID tripId, String action, String key) {
        return step(identityId, tripId, action, key, Tap.NONE);
    }

    /**
     * As above, with when and where the rider tapped (blueprint A4): the step's time is the tap's (occurred), and the
     * kitchen zone is judged by the tap's own fix when it was taken near the tap. An arrival earlier than now counts only
     * with a real fix, accurate to 100 m, at the kitchen (300 m) or the drop (250 m): it would raise waiting pay or shorten
     * the door wait.
     */
    @Transactional
    public Trip step(UUID identityId, UUID tripId, String action, String key, Tap tap) {
        String[] move = STEPS.get(action);
        if (move == null) {
            throw FleetApiException.invalid("Unknown trip step.");
        }
        Rider rider = rider(identityId);
        Locked trip = lock(tripId, rider);
        // The body is only the tap, so the step itself is the request: a second food-not-ready tap keeps its key.
        String request = requestHash("/trips/" + tripId + "/" + action);
        if (replayed(tripId, key, request).isPresent() || (trip.state().equals(move[1]) && !"food-not-ready".equals(action))) {
            return view(tripId);
        }
        requireState(trip, move[0], "This trip has moved on. Refreshing it now.");
        Instant occurred = occurred(trip, tap);
        RiderFix fix = fixNear(tap.fix(), tap.ageMs() == null ? 0 : Math.max(0, tap.ageMs()));
        // food-not-ready can start the kitchen wait too, so it needs the same evidence as an arrival.
        boolean atKitchen = "arrived-pickup".equals(action) || "food-not-ready".equals(action);
        boolean atDrop = "arrived-drop".equals(action);
        // The tap's own fix, taken at the tap, at the place: also what lets the door wait start at an aged arrival tap.
        boolean evidenced = atKitchen ? evidence(fix, trip.kitchenLat(), trip.kitchenLng(), KITCHEN_ZONE_M)
            : atDrop && evidence(fix, trip.dropLat(), trip.dropLng(), DROP_ZONE_M);
        if ((atKitchen || atDrop) && occurred.isBefore(trip.now()) && !evidenced) {
            occurred = trip.now();
            fix = fixNear(tap.fix(), 0);
        }
        Double fromKitchen = null;
        if (atKitchen) {
            fromKitchen = fix == null ? metresFromKitchen(rider.id(), trip) : Boolean.TRUE.equals(fix.mock()) ? null
                : RoadDistanceClient.straightLineMetres(fix.lat(), fix.lng(), trip.kitchenLat(), trip.kitchenLng());
        }
        boolean inZone = fromKitchen != null && fromKitchen <= KITCHEN_ZONE_M;
        Timestamp at = Timestamp.from(occurred);
        jdbc.update("UPDATE fleet_schema.trip SET state = ?, version = version + 1, updated_at = now(), "
            + "arrived_kitchen_at = CASE WHEN ? THEN COALESCE(arrived_kitchen_at, ?) ELSE arrived_kitchen_at END, "
            + "picked_up_at = CASE WHEN ? THEN ? ELSE picked_up_at END, arrived_drop_at = CASE WHEN ? THEN ? ELSE arrived_drop_at END "
            + "WHERE id = ?", move[1], inZone, at, "picked-up".equals(action), at, "arrived-drop".equals(action), at, tripId);
        Map<String, Object> detail = new java.util.HashMap<>();
        if (fromKitchen != null) {
            detail.put("metresFromKitchen", Math.round(fromKitchen));
            detail.put("insideKitchenZone", inZone);
        }
        if (atDrop) {
            detail.put("doorEvidence", evidenced);
        }
        event(tripId, action.toUpperCase(java.util.Locale.ROOT).replace('-', '_'), rider.id(), key, request, withTap(detail, tap), tap.fix());
        if (!"food-not-ready".equals(action)) {
            bridge.publish(tripId);
        }
        return view(tripId);
    }

    /**
     * When the step happened, by the database clock (blueprint A4): now minus the tap's age (at most 30 minutes), never
     * before the trip's previous step. Without an age (an app before 1.1.0), now.
     */
    static Instant occurred(Locked trip, Tap tap) {
        if (tap.ageMs() == null) {
            return trip.now();
        }
        Instant tapped = trip.now().minusMillis(Math.max(0, Math.min(MAX_STEP_AGE.toMillis(), tap.ageMs())));
        return trip.previousAt() != null && tapped.isBefore(trip.previousAt()) ? trip.previousAt() : tapped;
    }

    /**
     * The tap's fix if it was taken within 2 minutes of the tap, tapAgeMs ago. Both ages are by the phone's clocks at the
     * same moment, so the phone's wall clock plays no part; a fix without ageMs (an app before 1.1.0) is never used.
     */
    static RiderFix fixNear(RiderFix fix, long tapAgeMs) {
        if (fix == null || fix.lat() == null || fix.lng() == null || fix.ageMs() == null) {
            return null;
        }
        return Math.abs(fix.ageMs() - tapAgeMs) <= FIX_NEAR_TAP.toMillis() ? fix : null;
    }

    /** A real fix, accurate to 100 m, within withinM of the place: what lets an earlier arrival time count. */
    static boolean evidence(RiderFix fix, double lat, double lng, int withinM) {
        return fix != null && !Boolean.TRUE.equals(fix.mock()) && fix.accuracyM() != null && fix.accuracyM() <= EVIDENCE_ACCURACY_M
            && RoadDistanceClient.straightLineMetres(fix.lat(), fix.lng(), lat, lng) <= withinM;
    }

    /** The step event's detail plus the tap's age, for the sync-delay query (PILOT-HEALTH.md). */
    private static Map<String, Object> withTap(Map<String, ?> detail, Tap tap) {
        Map<String, Object> all = new java.util.HashMap<>(detail);
        if (tap.ageMs() != null) {
            all.put("ageMs", tap.ageMs());
        }
        return all;
    }

    /**
     * Delivered with the customer's code, checked by order-service (never retried; the code is never stored or logged).
     * Wrong: 422 OTP_INVALID with attemptsLeft (4 to 1). The fifth wrong code and every code after it: 423 OTP_LOCKED, and
     * the photo route opens; so it does at once for an order accepted before delivery codes existed (order-service 404),
     * whose customer has no code. A repeated Idempotency-Key gets the first answer without asking order-service again.
     * A code the app sent with capturedOffline (typed without signal, the rider told to go) that is refused alerts ops once
     * per trip (FLEET_OFFLINE_OTP_INVALID, decision E4).
     */
    public Trip deliveredByOtp(UUID identityId, UUID tripId, String otp, String key) {
        return deliveredByOtp(identityId, tripId, otp, key, Tap.NONE);
    }

    /** As above; the tap's age and fix are kept on the DELIVERED event. */
    public Trip deliveredByOtp(UUID identityId, UUID tripId, String otp, String key, Tap tap) {
        if (otp == null || !otp.matches("[0-9]{4}")) {
            throw FleetApiException.invalid("Enter the 4-digit OTP the customer reads out.");
        }
        Rider rider = rider(identityId);
        // Never the code: the hash is stored beside the trip id, so its 4 digits could be recovered from it.
        String request = requestHash("/trips/" + tripId + "/delivered", "method", "OTP");
        Locked trip = transaction.execute(status -> {
            Locked locked = lock(tripId, rider);
            replay(tripId, key, request);
            return locked;
        });
        if ("DELIVERED".equals(trip.state())) {
            return view(tripId);
        }
        requireState(trip, "AT_DROP", "Tap \"I've reached the customer\" first.");
        Optional<String> lockedFor = jdbc.queryForList("SELECT COALESCE(detail ->> 'reason', '') FROM fleet_schema.trip_event WHERE trip_id = ? "
            + "AND kind = 'OTP_LOCKED' LIMIT 1", String.class, tripId).stream().findFirst();
        if (lockedFor.isPresent()) {
            alertIfTypedOffline(tap, tripId, rider.id());
            throw otpLockedError(lockedFor.get());
        }
        DeliveryCodeClient.Result result = codes.verify(trip.chefSubOrderId(), otp);
        if (result.outcome() == DeliveryCodeClient.Outcome.UNAVAILABLE) {
            throw new FleetApiException(503, "OTP_UNAVAILABLE", "We couldn't check the OTP just now. Try again, or call rider support.");
        }
        Optional<FleetApiException> refusal = transaction.execute(status -> {
            Locked now = lock(tripId, rider);
            // The same key may have landed while order-service checked the code: that answer, or 422 for another request.
            replay(tripId, key, request);
            if ("DELIVERED".equals(now.state())) {
                return Optional.<FleetApiException>empty();
            }
            requireState(now, "AT_DROP", "Tap \"I've reached the customer\" first.");
            if (result.outcome() == DeliveryCodeClient.Outcome.VERIFIED) {
                deliver(tripId, rider.id(), key, request, withTap(Map.of("method", "OTP"), tap), tap.fix(), false, null);
                return Optional.<FleetApiException>empty();
            }
            String reason = result.outcome() == DeliveryCodeClient.Outcome.NOT_FOUND ? NO_CODE : "";
            boolean lockedNow = !reason.isEmpty() || result.outcome() == DeliveryCodeClient.Outcome.LOCKED || result.attemptsLeft() < 1;
            event(tripId, lockedNow ? "OTP_LOCKED" : "OTP_INVALID", rider.id(), key, request,
                !lockedNow ? Map.of("attemptsLeft", result.attemptsLeft()) : reason.isEmpty() ? Map.of() : Map.of("reason", reason));
            return Optional.of(lockedNow ? otpLockedError(reason) : otpInvalid(result.attemptsLeft()));
        });
        if (refusal.isPresent()) {
            alertIfTypedOffline(tap, tripId, rider.id());
            throw refusal.get(); // after the attempt is stored, so a retried key gets the same answer
        }
        return view(tripId);
    }

    /**
     * A code typed offline was refused: the rider has left the door, so ops sorts it out with the customer and the rider. The
     * event's fixed key makes it once per trip; the alert goes on its own thread, so the rider's queue never waits for it.
     */
    private void alertIfTypedOffline(Tap tap, UUID tripId, UUID riderId) {
        if (!tap.capturedOffline() || jdbc.update("""
            INSERT INTO fleet_schema.trip_event (id, trip_id, kind, actor_type, idempotency_key, trip_version)
            SELECT ?, id, 'OFFLINE_OTP_ALERTED', 'SYSTEM', 'offline-otp-alert', version FROM fleet_schema.trip WHERE id = ?
            ON CONFLICT (trip_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING""", UUID.randomUUID(), tripId) != 1) {
            return;
        }
        String orderCode = jdbc.queryForObject("SELECT order_code FROM fleet_schema.trip WHERE id = ?", String.class, tripId);
        Map<String, String> data = Map.of("tripId", tripId.toString(), "orderCode", String.valueOf(orderCode), "riderId", riderId.toString());
        Thread.ofVirtual().name("fleet-offline-otp-alert").start(() -> alerts.opsAlert("FLEET_OFFLINE_OTP_INVALID",
            "Delivery code typed offline didn't match, order " + orderCode,
            "The rider typed the customer's code without signal and was told they could leave. The code didn't match. Call the "
                + "customer to check they have the food, then the rider.", data));
    }

    /**
     * Delivered with a photo, for a customer who did not answer: only after two logged calls and the unreachable wait since
     * arriving at the drop, or once the OTP is locked. The photo goes to private storage and the trip's pay is held for ops.
     */
    public Trip deliveredByPhoto(UUID identityId, UUID tripId, Integer callsMade, MultipartFile photo, String key) {
        return deliveredByPhoto(identityId, tripId, callsMade, photo, key, Tap.NONE);
    }

    /** As above; the unreachable wait is measured to when the photo was taken (the tap), not to when it reached us. */
    public Trip deliveredByPhoto(UUID identityId, UUID tripId, Integer callsMade, MultipartFile photo, String key, Tap tap) {
        Rider rider = rider(identityId);
        byte[] read = readPhoto(photo);
        // Never the photo or callsMade: a retry may re-encode the photo, count the calls again or come without it (P1-07).
        String request = requestHash("/trips/" + tripId + "/delivered", "method", "PHOTO");
        Locked trip = transaction.execute(status -> {
            Locked locked = lock(tripId, rider);
            replay(tripId, key, request);
            return locked;
        });
        if ("DELIVERED".equals(trip.state())) {
            return view(tripId); // a retry whose answer was lost gets the trip, with or without the photo it no longer has
        }
        byte[] bytes = photoBytes(photo, read);
        requireState(trip, "AT_DROP", "Tap \"I've reached the customer\" first.");
        Map<String, Object> detail = new java.util.HashMap<>(Map.of("method", "PHOTO", "callsMade", callsMade == null ? 0 : callsMade));
        if (!otpLocked(tripId)) {
            if (callsMade == null || callsMade < 2) {
                throw FleetApiException.unprocessable("CALLS_REQUIRED", "Call the customer twice before leaving the order.");
            }
            detail.put("doorWaitFrom", requireUnreachableWaitOver(tripId, trip, tap).toString());
        }
        String blob = "riders/" + rider.id() + "/trips/" + tripId + "/delivery-" + UUID.randomUUID()
            + ("image/png".equals(photo.getContentType()) ? ".png" : ".jpg");
        // shortcut: a trip that changes between upload and save leaves an unreferenced photo; sweep if it ever shows up.
        storage.upload(blob, bytes, photo.getContentType(), false);
        transaction.executeWithoutResult(status -> {
            Locked now = lock(tripId, rider);
            replay(tripId, key, request); // the same key may have landed during the upload
            if (!"DELIVERED".equals(now.state())) {
                requireState(now, "AT_DROP", "Tap \"I've reached the customer\" first.");
                detail.put("photoBlob", blob);
                deliver(tripId, rider.id(), key, request, withTap(detail, tap), tap.fix(), true, PHOTO_HOLD);
            }
        });
        return view(tripId);
    }

    /**
     * failed {reason, note}, only after pickup. CUSTOMER_UNREACHABLE needs the drop and the unreachable wait: full pay.
     * WRONG_ADDRESS, CUSTOMER_REFUSED, UNSAFE: full pay plus the return to the kitchen. Either way held for ops to check.
     */
    @Transactional
    public Trip failed(UUID identityId, UUID tripId, String reason, String note, String key) {
        return failed(identityId, tripId, reason, note, key, Tap.NONE);
    }

    /** As above; CUSTOMER_UNREACHABLE's wait is measured to the tap. */
    @Transactional
    public Trip failed(UUID identityId, UUID tripId, String reason, String note, String key, Tap tap) {
        if (reason == null || !FAIL_REASONS.contains(reason)) {
            throw FleetApiException.invalid("Choose why the delivery failed.");
        }
        Rider rider = rider(identityId);
        Locked trip = lock(tripId, rider);
        String request = requestHash("/trips/" + tripId + "/failed", "reason", reason, "note", note == null || note.isBlank() ? null : note);
        if (replayed(tripId, key, request).isPresent() || "FAILED".equals(trip.state())) {
            return view(tripId);
        }
        if (!"PICKED_UP".equals(trip.state()) && !"AT_DROP".equals(trip.state())) {
            requireState(trip, "PICKED_UP", "You can only mark a trip failed after pickup.");
        }
        boolean unreachable = "CUSTOMER_UNREACHABLE".equals(reason);
        Map<String, Object> detail = new java.util.HashMap<>();
        if (unreachable) {
            requireState(trip, "AT_DROP", "Tap \"I've reached the customer\" first.");
            detail.put("doorWaitFrom", requireUnreachableWaitOver(tripId, trip, tap).toString());
        }
        jdbc.update("UPDATE fleet_schema.trip SET state = 'FAILED', cancel_reason = ?, finished_at = now(), version = version + 1, "
            + "updated_at = now() WHERE id = ?", reason, tripId);
        detail.put("reason", reason);
        if (note != null && !note.isBlank()) {
            detail.put("note", note.length() > 500 ? note.substring(0, 500) : note);
        }
        event(tripId, "FAILED", rider.id(), key, request, withTap(detail, tap), tap.fix());
        pay.finalizePay(tripId, unreachable ? Ending.CUSTOMER_UNREACHABLE : Ending.FAILED_AFTER_PICKUP, true, FAILED_HOLD);
        riderFree(tripId);
        bridge.publish(tripId);
        return view(tripId);
    }

    /**
     * Ops called the customer about a delivery code typed offline that was refused (decision E4), in the caller's
     * transaction, which holds the trip at the drop: they have the food (DELIVERED, full pay, not held) or they don't
     * (FAILED, the same pay held while ops checks with the rider). Either reaches the order.
     */
    public void checkedByOps(UUID tripId, boolean delivered) {
        jdbc.update("UPDATE fleet_schema.trip SET state = ?, cancel_reason = ?, finished_at = now(), version = version + 1, updated_at = now() "
            + "WHERE id = ?", delivered ? "DELIVERED" : "FAILED", delivered ? null : NOT_RECEIVED, tripId);
        event(tripId, delivered ? "DELIVERED" : "FAILED", null, null, null, Map.of("method", "OPS_CHECKED"));
        pay.finalizePay(tripId, Ending.DELIVERED, !delivered, delivered ? null : NOT_RECEIVED_HOLD);
        riderFree(tripId);
        bridge.publish(tripId);
    }

    private void deliver(UUID tripId, UUID riderId, String key, String request, Map<String, ?> detail, RiderFix fix, boolean held,
                         String holdReason) {
        jdbc.update("UPDATE fleet_schema.trip SET state = 'DELIVERED', finished_at = now(), version = version + 1, updated_at = now() "
            + "WHERE id = ?", tripId);
        event(tripId, "DELIVERED", riderId, key, request, detail, fix);
        pay.finalizePay(tripId, Ending.DELIVERED, held, holdReason);
        riderFree(tripId);
        bridge.publish(tripId);
    }

    /**
     * Ends the order's fleet trip: the customer or chef cancelled the order, or ops cancelled the trip (the craves_fleet
     * adapter's cancel). Open offers are withdrawn and every open stage is closed, so no rider can accept and the dispatch
     * tick books no courier after this. A rider on the trip gets the PLAN pay for its state: riding to the kitchen, the
     * pickup leg; at the kitchen, the cancellation fee plus the pickup leg; after pickup, full pay plus the return. Not
     * held: the rider did nothing wrong. Empty for an unknown trip; else the trip's state after this.
     */
    @Transactional
    public Optional<String> cancel(UUID tripId, String reason) {
        // Stage and offers before the trip, the order an accept locks them in, so a cancel racing an accept waits instead of
        // deadlocking; the stage again once the trip is held, for one the watchdog opened while it held the trip.
        String closeStages = "UPDATE fleet_schema.trip_stage SET state = 'CLOSED', outcome = 'CANCELLED', closed_at = now() WHERE trip_id = ? "
            + "AND state = 'OPEN'";
        jdbc.update(closeStages, tripId);
        jdbc.update("UPDATE fleet_schema.trip_offer SET state = 'WITHDRAWN', decided_at = now() WHERE trip_id = ? AND state = 'ACTIVE'", tripId);
        List<String> states = jdbc.queryForList("SELECT state FROM fleet_schema.trip WHERE id = ? FOR UPDATE", String.class, tripId);
        if (states.isEmpty()) {
            return Optional.empty();
        }
        jdbc.update(closeStages, tripId);
        String state = states.get(0);
        if (!"SEARCHING".equals(state) && !List.of("ASSIGNED", "AT_PICKUP", "PICKED_UP", "AT_DROP").contains(state)) {
            return Optional.of(state);
        }
        jdbc.update("UPDATE fleet_schema.trip SET state = 'CANCELLED', cancel_reason = ?, finished_at = now(), version = version + 1, "
            + "updated_at = now() WHERE id = ?", reason, tripId);
        event(tripId, "CANCELLED", null, null, null, Map.of("stateBefore", state));
        if ("SEARCHING".equals(state)) {
            return Optional.of("CANCELLED"); // no rider took it: nothing to pay
        }
        tellRider(tripId, ORDER_CANCELLED.equals(reason) ? "ORDER_CANCELLED" : "CANCELLED");
        pay.finalizePay(tripId, switch (state) {
            case "ASSIGNED" -> Ending.CANCELLED_TO_KITCHEN;
            case "AT_PICKUP" -> Ending.CANCELLED_AT_KITCHEN;
            default -> Ending.FAILED_AFTER_PICKUP;
        }, false, null);
        riderFree(tripId);
        return Optional.of("CANCELLED");
    }

    /**
     * Tells the trip's rider at once, after this transaction commits, that the trip ended without them (R16 item 11): ops
     * cancelled it (CANCELLED), gave it to Borzo or Pidge (RELEASED) or to another rider (HANDED_TO_RIDER), or the order was
     * cancelled (ORDER_CANCELLED). Before, the phone learnt it only on its next /locations call. Best effort: a failed push
     * changes nothing, and /locations still carries the ended trip.
     */
    public void tellRider(UUID tripId, String reason) {
        push(tripId, "ENDED", reason);
    }

    /**
     * Rings the phone of the rider ops gave this trip to, after this transaction commits (R22 item 15, behind
     * craves.fleet.ops-assign-push-enabled). Best effort, as tellRider: a failed push changes nothing and writes nothing
     * about the rider, and /locations still carries the trip.
     */
    public void tellAssigned(UUID tripId) {
        push(tripId, "ASSIGNED", "OPS");
    }

    private void push(UUID tripId, String what, String reason) {
        UUID riderId = jdbc.queryForList("SELECT rider_id FROM fleet_schema.trip WHERE id = ? AND rider_id IS NOT NULL", UUID.class, tripId)
            .stream().findFirst().orElse(null);
        if (riderId == null || alerts == null) {
            return;
        }
        Runnable send = () -> Thread.ofVirtual().name("ASSIGNED".equals(what) ? "fleet-trip-assigned-push" : "fleet-trip-ended-push").start(() -> {
            try {
                String token = jdbc.queryForList("SELECT fcm_token FROM fleet_schema.rider_device WHERE rider_id = ? AND state = 'BOUND' "
                    + "AND fcm_token IS NOT NULL", String.class, riderId).stream().findFirst().orElse(null);
                String result = token == null ? "NO_TOKEN"
                    : "ASSIGNED".equals(what) ? alerts.tripAssigned(token, tripId) : alerts.tripEnded(token, tripId, reason);
                LOGGER.info("FLEET_TRIP_{}_PUSH trip={} rider={} reason={} result={}", what, tripId, riderId, reason, result);
            } catch (RuntimeException exception) {
                LOGGER.warn("FLEET_TRIP_{}_PUSH trip={} failed: {}", what, tripId, exception.getClass().getSimpleName());
            }
        });
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    send.run();
                }
            });
        } else {
            send.run();
        }
    }

    /** The rider-v1 Trip; payLines are the final ones once the trip ended with pay, else the locked offer lines. */
    public Trip view(UUID tripId) {
        return jdbc.queryForObject(VIEW + "WHERE t.id = ?", (row, n) -> trip(row), tripId);
    }

    private Trip trip(ResultSet row) throws SQLException {
        String finalLines = row.getString("final_lines");
        List<PayLine> lines = read(finalLines != null ? finalLines : row.getString("offer_lines"));
        Long finalPay = (Long) row.getObject("final_pay_paise");
        Long lockedPay = (Long) row.getObject("pay_paise");
        Integer freeMinutes = (Integer) row.getObject("wait_free_minutes");
        Integer unreachableMinutes = (Integer) row.getObject("unreachable_wait_minutes");
        // A retry soon after the end still gets the customer; later the rider has no more use for who and where they were.
        boolean hidden = row.getBoolean("customer_hidden");
        return new Trip(row.getObject("id", UUID.class).toString(), row.getInt("version"), FleetTripModels.step(row.getString("state")),
            row.getString("order_code"), row.getInt("items_count"), finalPay != null ? finalPay : lockedPay != null ? lockedPay : 0,
            new Kitchen(row.getString("kitchen_area"), row.getString("kitchen_address"), row.getString("kitchen_landmark"),
                row.getDouble("kitchen_lat"), row.getDouble("kitchen_lng"), row.getString("kitchen_name"), row.getString("chef_phone")),
            hidden ? new Customer(row.getString("drop_area"), null, null, null, null, null, null)
                : new Customer(row.getString("drop_area"), row.getString("drop_address"), row.getString("drop_landmark"),
                    row.getDouble("drop_lat"), row.getDouble("drop_lng"), row.getString("customer_first_name"), row.getString("customer_phone")),
            instant(row.getTimestamp("arrived_kitchen_at")), freeMinutes == null ? 0 : freeMinutes * 60L,
            unreachableMinutes == null ? 0 : unreachableMinutes * 60L, (Long) row.getObject("wait_per_minute_paise"),
            row.getString("cancel_reason"), lines, row.getBoolean("sealed"), instant(row.getTimestamp("chef_ready_at")),
            row.getString("rate_card_version"), (Long) row.getObject("offer_pay_paise"), (Integer) row.getObject("pickup_distance_m"),
            (Integer) row.getObject("drop_distance_m"), instant(row.getTimestamp("picked_up_at")), instant(row.getTimestamp("finished_at")));
    }

    /**
     * The rider's own trip, row-locked for the step, with its places, its latest step time and the database clock. A trip
     * that ended or went to another courier is 409 TRIP_NOT_ACTIVE.
     */
    private Locked lock(UUID tripId, Rider rider) {
        return jdbc.query("""
                SELECT state, chef_sub_order_id, kitchen_lat, kitchen_lng, drop_lat, drop_lng,
                       GREATEST(accepted_at, arrived_kitchen_at, picked_up_at, arrived_drop_at) AS previous_at, now() AS db_now
                FROM fleet_schema.trip WHERE id = ? AND rider_id = ? AND provider = 'CRAVES_FLEET' FOR UPDATE""",
                (row, n) -> new Locked(row.getString("state"), row.getObject("chef_sub_order_id", UUID.class), row.getDouble("kitchen_lat"),
                    row.getDouble("kitchen_lng"), row.getDouble("drop_lat"), row.getDouble("drop_lng"), instant(row.getTimestamp("previous_at")),
                    row.getTimestamp("db_now").toInstant()), tripId, rider.id())
            .stream().findFirst().orElseThrow(() -> FleetApiException.notFound("TRIP_NOT_FOUND", "This trip is not yours."));
    }

    private static void requireState(Locked trip, String needed, String message) {
        if (List.of("DELIVERED", "FAILED", "CANCELLED").contains(trip.state())) {
            throw FleetApiException.conflict("TRIP_NOT_ACTIVE", "This trip has ended. Check Home for your next order.");
        }
        if (!needed.equals(trip.state())) {
            throw FleetApiException.conflict("STEP_CONFLICT", message);
        }
    }

    /** The first answer for a repeated Idempotency-Key: a stored wrong-OTP refusal is thrown again. */
    private void replay(UUID tripId, String key, String request) {
        Optional<Map<String, Object>> earlier = replayed(tripId, key, request);
        if (earlier.isPresent() && "OTP_INVALID".equals(earlier.get().get("kind"))) {
            throw otpInvalid(((Number) earlier.get().get("attempts_left")).intValue());
        }
        if (earlier.isPresent() && "OTP_LOCKED".equals(earlier.get().get("kind"))) {
            throw otpLockedError((String) earlier.get().get("reason"));
        }
    }

    /**
     * The event a repeated Idempotency-Key stored, if any. The key is bound to the request it first came with
     * (requestHash): another request with it is 422 IDEMPOTENCY_KEY_REUSED. A row from before V177 replays as it always did.
     */
    private Optional<Map<String, Object>> replayed(UUID tripId, String key, String request) {
        Optional<Map<String, Object>> earlier = key == null ? Optional.empty() : jdbc.queryForList("SELECT kind, "
            + "(detail ->> 'attemptsLeft')::int AS attempts_left, COALESCE(detail ->> 'reason', '') AS reason, request_hash "
            + "FROM fleet_schema.trip_event WHERE trip_id = ? AND idempotency_key = ?", tripId, key).stream().findFirst();
        Object first = earlier.map(row -> row.get("request_hash")).orElse(null);
        if (first != null && !request.equals(first)) {
            // The app never does this: one means a client bug that dropped a rider's queued steps.
            LOGGER.warn("FLEET_IDEMPOTENCY_KEY_REUSED trip={} key={}", tripId, key);
            throw FleetApiException.unprocessable("IDEMPOTENCY_KEY_REUSED", KEY_REUSED);
        }
        return earlier;
    }

    /**
     * The request a rider's Idempotency-Key is bound to (Phase C): SHA-256 hex of the method, the path under /api/v1/rider
     * (it names the step) and, as canonical JSON (keys sorted, nulls left out), the body fields that decide it, given as
     * name, value pairs: a delivery's method (OTP or PHOTO), a failure's reason and note. Never the delivery code (unsalted,
     * beside a known trip id, 4 digits are found in 10,000 tries), the photo or callsMade (a retry may re-encode the photo
     * or count the calls again), nor the tap (ageMs, fix, capturedOffline): the app sends it again, aged, with every retry.
     */
    static String requestHash(String path, Object... fields) {
        Map<String, Object> body = new TreeMap<>();
        for (int i = 0; i < fields.length; i += 2) {
            if (fields[i + 1] != null) {
                body.put((String) fields[i], fields[i + 1]);
            }
        }
        try {
            return sha256(("POST /api/v1/rider" + path + "\n" + CANONICAL.writeValueAsString(body)).getBytes(StandardCharsets.UTF_8));
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("A rider request could not be hashed", exception);
        }
    }

    static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }

    private boolean otpLocked(UUID tripId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM fleet_schema.trip_event WHERE trip_id = ? "
            + "AND kind = 'OTP_LOCKED')", Boolean.class, tripId));
    }

    /**
     * The unreachable wait must be over at this tap (the photo, or failed CUSTOMER_UNREACHABLE). It runs from the "I've
     * reached the customer" tap to this one, both timed from the phone's tap ages (app 1.1.0), so a door with no signal
     * still counts its wait when both steps sync later. An arrival tap aged over 60 seconds counts only when its event has
     * doorEvidence true (a real fix taken at the tap, within 250 m of the drop); without it, or on an event from before
     * that key existed, the wait runs from the server's arrived_drop_at. A tapped arrival
     * never counts from before the accept (the server's own time). Photo and failed deliveries are held for ops either way, and
     * the event keeps doorWaitFrom for that check. Without ages (older apps): arrived_drop_at to now, as before. Returns
     * when the wait started.
     */
    private Instant requireUnreachableWaitOver(UUID tripId, Locked trip, Tap tap) {
        Instant tapped = tap.ageMs() == null ? trip.now() : trip.now().minusMillis(Math.max(0, Math.min(MAX_DOOR_TAP_AGE_MS, tap.ageMs())));
        Map<String, Object> wait = jdbc.queryForMap("""
            SELECT CASE WHEN a.tapped IS NULL THEN t.arrived_drop_at ELSE GREATEST(a.tapped, t.accepted_at) END AS since,
                   rc.unreachable_wait_minutes AS minutes
            FROM fleet_schema.trip t
            JOIN fleet_schema.rate_card rc ON rc.version = t.rate_card_version
            LEFT JOIN LATERAL (SELECT e.created_at - make_interval(secs => LEAST(GREATEST((e.detail ->> 'ageMs')::float8, 0), ?) / 1000.0)
                                 AS tapped
                               FROM fleet_schema.trip_event e
                               WHERE e.trip_id = t.id AND e.kind = 'ARRIVED_DROP' AND (e.detail ->> 'ageMs') IS NOT NULL
                                 AND ((e.detail ->> 'ageMs')::float8 <= ? OR (e.detail ->> 'doorEvidence') = 'true')
                               ORDER BY e.created_at LIMIT 1) a ON true
            WHERE t.id = ?""", (double) MAX_DOOR_TAP_AGE_MS, (double) DOOR_TAP_TOLERANCE_MS, tripId);
        Instant since = ((Timestamp) wait.get("since")).toInstant();
        if (since.plus(Duration.ofMinutes(((Number) wait.get("minutes")).longValue())).isAfter(tapped)) {
            throw FleetApiException.unprocessable("WAIT_NOT_OVER", "Wait at the door until the timer ends, then try again.");
        }
        return since;
    }

    /** Metres from the kitchen by the rider's latest fix, if it is real (not mock) and under 2 minutes old; else null. */
    private Double metresFromKitchen(UUID riderId, Locked trip) {
        return jdbc.query("SELECT lat, lng FROM fleet_schema.rider_position_latest WHERE rider_id = ? AND NOT mock "
                + "AND received_at > now() - INTERVAL '2 minutes'", (row, n) -> RoadDistanceClient.straightLineMetres(row.getDouble("lat"),
                row.getDouble("lng"), trip.kitchenLat(), trip.kitchenLng()), riderId)
            .stream().findFirst().orElse(null);
    }

    /** The photo as sent, read once (up to one byte over the limit); null without one, or when it can't be read. */
    private static byte[] readPhoto(MultipartFile photo) {
        if (photo == null || photo.isEmpty() || photo.getSize() > MAX_PHOTO_BYTES) {
            return null;
        }
        try (java.io.InputStream input = photo.getInputStream()) {
            return input.readNBytes(MAX_PHOTO_BYTES + 1);
        } catch (java.io.IOException exception) {
            return null;
        }
    }

    /** The bytes readPhoto read, once they are the whole JPEG or PNG under 10 MB; else 422 PHOTO_REQUIRED. */
    private static byte[] photoBytes(MultipartFile photo, byte[] bytes) {
        if (bytes == null || bytes.length != photo.getSize() || photo.getContentType() == null
            || !List.of("image/jpeg", "image/png").contains(photo.getContentType())
            || !FleetStorage.signatureMatches(photo.getContentType(), bytes)) {
            throw FleetApiException.unprocessable("PHOTO_REQUIRED", "Take a clear photo of the order at the door, under 10 MB.");
        }
        return bytes;
    }

    static FleetApiException otpInvalid(int attemptsLeft) {
        return new FleetApiException(422, "OTP_INVALID", "That OTP didn't match. Ask the customer to read it again.", attemptsLeft);
    }

    static FleetApiException otpLockedError() {
        return otpLockedError("");
    }

    static FleetApiException otpLockedError(String reason) {
        return new FleetApiException(423, "OTP_LOCKED", NO_CODE.equals(reason) ? "This order has no OTP. Use the photo option; ops will check it."
            : "Too many wrong OTPs. Use the photo option; ops will check it.");
    }

    private Trip notWon(UUID offerId, Rider rider) {
        Map<String, Object> offer = jdbc.queryForList("SELECT o.state, o.trip_id, t.rider_id AS trip_rider, t.state AS trip_state, "
            + ORDER_IS_CANCELLED + " AS order_cancelled FROM fleet_schema.trip_offer o JOIN fleet_schema.trip t ON t.id = o.trip_id "
            + "WHERE o.id = ? AND o.rider_id = ?", offerId, rider.id())
            .stream().findFirst().orElseThrow(FleetTripService::offerNotFound);
        if ("ACCEPTED".equals(offer.get("state"))) {
            return view((UUID) offer.get("trip_id")); // the winner's repeat: the first answer again
        }
        if (Boolean.TRUE.equals(offer.get("order_cancelled"))
            || ("CANCELLED".equals(offer.get("trip_state")) && offer.get("trip_rider") == null)) {
            throw FleetApiException.conflict("ORDER_CANCELLED", "This order was cancelled. Watch for the next one.");
        }
        if ("LOST".equals(offer.get("state")) || (offer.get("trip_rider") != null && !rider.id().equals(offer.get("trip_rider")))) {
            throw taken();
        }
        throw expired();
    }

    void event(UUID tripId, String kind, UUID riderId, String idempotencyKey, String requestHash, Map<String, ?> detail) {
        event(tripId, kind, riderId, idempotencyKey, requestHash, detail, null);
    }

    /**
     * With the fix the rider's phone had when they tapped, if it sent one with sane coordinates. The key's requestHash is
     * kept beside it, so a repeat of the key is checked against the request it came with.
     */
    void event(UUID tripId, String kind, UUID riderId, String idempotencyKey, String requestHash, Map<String, ?> detail, RiderFix fix) {
        boolean located = fix != null && fix.lat() != null && fix.lng() != null && Math.abs(fix.lat()) <= 90 && Math.abs(fix.lng()) <= 180;
        try {
            jdbc.update("INSERT INTO fleet_schema.trip_event (id, trip_id, kind, actor_type, actor_id, idempotency_key, request_hash, "
                + "trip_version, detail, lat, lng, mock) SELECT ?, id, ?, ?, ?, ?, ?, version, CAST(? AS jsonb), ?, ?, ? FROM fleet_schema.trip "
                + "WHERE id = ? ON CONFLICT (trip_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING", UUID.randomUUID(), kind,
                riderId == null ? "SYSTEM" : "RIDER", riderId, idempotencyKey, requestHash, json.writeValueAsString(detail),
                located ? fix.lat() : null, located ? fix.lng() : null, located ? Boolean.TRUE.equals(fix.mock()) : null, tripId);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Trip event could not be stored", exception);
        }
    }

    Rider rider(UUID identityId) {
        return jdbc.query("SELECT id, status FROM fleet_schema.rider WHERE identity_id = ?",
            (row, n) -> new Rider(row.getObject("id", UUID.class), row.getString("status")), identityId).stream().findFirst()
            .orElseThrow(() -> new FleetApiException(403, "NOT_A_RIDER", "This account is not a Craves rider."));
    }

    private Rider activeRider(UUID identityId) {
        Rider rider = rider(identityId);
        if (!"ACTIVE".equals(rider.status())) {
            throw new FleetApiException(403, "RIDER_NOT_ACTIVE", "Your account can't take orders right now. Check Home for why.");
        }
        return rider;
    }

    List<PayLine> read(String lines) {
        if (lines == null) {
            return List.of();
        }
        try {
            return json.readValue(lines, LINES);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Stored pay lines are unreadable", exception);
        }
    }

    static Instant instant(Timestamp value) {
        return value == null ? null : value.toInstant();
    }

    static FleetApiException taken() {
        return FleetApiException.conflict("OFFER_TAKEN", "Another rider took this order.");
    }

    static FleetApiException expired() {
        return new FleetApiException(410, "OFFER_EXPIRED", "This offer has ended. Watch for the next one.");
    }

    static FleetApiException offerNotFound() {
        return FleetApiException.notFound("OFFER_NOT_FOUND", "This offer is not available.");
    }

    record Rider(UUID id, String status) {
    }

    /**
     * When and where the rider tapped a step (app 1.1.0, blueprint A4): ageMs, how long before the request, by the phone's
     * own clock between two readings; fix, the phone's fix then (its own ageMs times it); capturedOffline, the app sent it
     * after the tap, having told the rider it would sync (only a delivery code uses it). NONE for older apps.
     */
    public record Tap(Long ageMs, RiderFix fix, boolean capturedOffline) {
        public static final Tap NONE = new Tap(null, null);

        public Tap(Long ageMs, RiderFix fix) {
            this(ageMs, fix, false);
        }
    }

    /** previousAt is the trip's latest step time so far; now is the database clock of the step's transaction. */
    record Locked(String state, UUID chefSubOrderId, double kitchenLat, double kitchenLng, double dropLat, double dropLng,
                  Instant previousAt, Instant now) {
    }
}
