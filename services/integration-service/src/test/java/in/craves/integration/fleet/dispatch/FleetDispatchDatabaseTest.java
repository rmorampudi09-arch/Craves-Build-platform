package in.craves.integration.fleet.dispatch;

import static in.craves.integration.fleet.dispatch.FleetDispatchFixtures.KITCHEN_LAT;
import static in.craves.integration.fleet.dispatch.FleetDispatchFixtures.KITCHEN_LNG;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import in.craves.integration.delivery.command.DeliveryCommandModels.DeliveryCommandMessage;
import in.craves.integration.delivery.command.DeliveryCommandRepository;
import in.craves.integration.delivery.command.DeliveryCommandWake;
import in.craves.integration.delivery.command.DeliveryOutboxRepository;
import in.craves.integration.delivery.command.DeliveryProviderRouter.DeliveryProviderTemporarilyUnavailableException;
import in.craves.integration.delivery.command.DeliveryServiceBusPublisher;
import in.craves.integration.delivery.status.DeliveryStatusUpdateService;
import in.craves.integration.fleet.FleetApiException;
import in.craves.integration.fleet.FleetDatabase;
import in.craves.integration.fleet.FleetPolicyStore;
import in.craves.integration.fleet.FleetPolicyStore.DispatchPolicy;
import in.craves.integration.fleet.FleetRain;
import in.craves.integration.fleet.FleetTestMode;
import in.craves.integration.fleet.client.DeliveryCodeClient;
import in.craves.integration.fleet.client.RiderPushClient;
import in.craves.integration.fleet.client.RoadDistanceClient;
import in.craves.integration.fleet.eta.FleetEta;
import in.craves.integration.fleet.money.FleetEarnings;
import in.craves.integration.fleet.trip.FleetStatusBridge;
import in.craves.integration.fleet.trip.FleetTripModels;
import in.craves.integration.fleet.trip.FleetTripPay;
import in.craves.integration.fleet.trip.FleetTripService;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.OptionalLong;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.support.TransactionTemplate;

/** The fleet stage of the dispatch chain (PLAN F8a, F9) against a real database. */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class FleetDispatchDatabaseTest {
    final FleetDatabase fleet = new FleetDatabase();
    final ObjectMapper json = JsonMapper.builder().findAndAddModules().build();
    final RoadDistanceClient roads = mock(RoadDistanceClient.class);
    final RiderPushClient push = mock(RiderPushClient.class);
    FleetDispatcher dispatcher;
    UUID chefSubOrderId;
    DeliveryCommandMessage command;

    @BeforeEach
    void setUp() {
        dispatcher = new FleetDispatcher(fleet.db, fleet.transactions, new FleetPolicyStore(fleet.db, json),
            new FleetTestMode(fleet.db, FleetDatabase.properties(true)), roads, push, json);
        when(roads.meters(anyDouble(), anyDouble(), anyDouble(), anyDouble())).thenReturn(3500);
        when(push.offer(anyString(), org.mockito.ArgumentMatchers.any(), anyString(), anyString(), anyString(), anyInt())).thenReturn("SENT");
        chefSubOrderId = UUID.fromString("0bde0101-1111-4111-8111-111111111111");
        command = FleetDispatchFixtures.command(chefSubOrderId);
        FleetDispatchFixtures.kitchen(fleet.db, chefSubOrderId, true);
    }

    @Test
    void withNoPolicyInForceOrModeOffNothingIsTouched() {
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        assertThat(dispatcher.run(command, OptionalLong::empty, true)).as("the seeded draft policy never drives dispatch").isEmpty();
        FleetDispatchFixtures.policy(fleet.db, "off");
        assertThat(dispatcher.run(command, OptionalLong::empty, true)).isEmpty();
        assertThat(count("fleet_schema.trip")).isZero();
        verifyNoInteractions(roads, push);
    }

    @Test
    void shadowComputesAndLogsOnly() {
        FleetDispatchFixtures.policy(fleet.db, "shadow");
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        assertThat(dispatcher.run(command, () -> OptionalLong.of(9000), true)).isEmpty();
        assertThat(count("fleet_schema.trip")).isZero();
        assertThat(count("fleet_schema.trip_offer")).isZero();
        verifyNoInteractions(push);
    }

    @Test
    void anOrderPricedByRoadPaysTheRiderOnTheRoadMetresTheCustomerWasPricedOn() {
        // Checkout priced this delivery on 4.929 km of road (finance ROAD_ROUTE tariff). Dispatch must not measure again:
        // a second answer (3500 m here) would pay the rider on a different distance from the one the customer paid for.
        UUID priced = UUID.fromString("0bde0102-1111-4111-8111-111111111111");
        UUID chef = UUID.randomUUID();
        fleet.db.update("INSERT INTO payment_schema.finance_issued_snapshot (id, checkout_id, chef_order_id, chef_identity_id, snapshot_hash, payload) "
            + "VALUES (?, ?, ?, ?, ?, CAST(? AS jsonb))", UUID.randomUUID(), UUID.randomUUID(), priced, chef, "b".repeat(64),
            "{\"deliveryQuote\":{\"distanceKm\":\"4.929\",\"distanceBasis\":\"ROAD_ROUTE\"}}");
        fleet.db.update("INSERT INTO fleet_schema.test_mode_kitchen (chef_id) VALUES (?)", chef);
        FleetDispatchFixtures.policy(fleet.db, "live");
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);

        assertThatThrownBy(() -> dispatcher.run(FleetDispatchFixtures.command(priced), () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);

        Map<String, Object> trip = fleet.db.queryForMap("SELECT id, drop_distance_m FROM fleet_schema.trip WHERE chef_sub_order_id = ?", priced);
        assertThat(trip.get("drop_distance_m")).isEqualTo(4929);
        Map<String, Object> offer = fleet.db.queryForMap("SELECT drop_distance_m, pay_paise FROM fleet_schema.trip_offer WHERE trip_id = ?",
            trip.get("id"));
        assertThat(offer.get("drop_distance_m")).isEqualTo(4929);
        // The test card: 4000 base to 2 km, then 900 paise a km. 2929 m beyond the base is 2636.1 paise, 2636.
        assertThat(offer.get("pay_paise")).isEqualTo(6636L);
        verifyNoInteractions(roads);
    }

    @Test
    void liveWithoutAPublishedRateCardInForceOpensNoFleetStage() {
        // Behind RATE_CARD_REQUIRED: a live policy written some other way still never offers trips on draft pay.
        fleet.db.update("INSERT INTO fleet_schema.dispatch_policy (version, status, effective_from, published_at, mode, offer_seconds, "
            + "fleet_stage_seconds, radius_m, ranges) VALUES ('2026-09-v9', 'PUBLISHED', now() - INTERVAL '1 day', now(), 'live', 40, 60, "
            + "5000, '{}')");
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        assertThat(dispatcher.run(command, () -> OptionalLong.of(9000), true)).isEmpty();
        fleet.db.update("INSERT INTO fleet_schema.rate_card (version, status, effective_from, published_at, base_paise, base_drop_m, "
            + "drop_per_km_paise, pickup_free_m, pickup_per_km_paise, wait_free_minutes, wait_per_minute_paise, slot_guarantee_per_hour_paise, "
            + "ranges, summary_of_changes) SELECT '2026-11-v2', 'PUBLISHED', now() + INTERVAL '20 days', now(), base_paise, base_drop_m, "
            + "drop_per_km_paise, pickup_free_m, pickup_per_km_paise, wait_free_minutes, wait_per_minute_paise, slot_guarantee_per_hour_paise, "
            + "ranges, summary_of_changes FROM fleet_schema.rate_card WHERE version = '2026-10-v1'");
        assertThat(dispatcher.run(command, () -> OptionalLong.of(9000), true)).as("a card that starts later does not pay yet").isEmpty();
        assertThat(count("fleet_schema.trip")).isZero();
        verifyNoInteractions(push);
    }

    @Test
    void liveOffersTheThreeNearestEligibleRidersWithLockedPayAndWaits() throws Exception {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID second = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        UUID third = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.010, KITCHEN_LNG, 5, false);
        UUID fourth = FleetDispatchFixtures.riderOnShift(fleet, "+919800000004", KITCHEN_LAT + 0.015, KITCHEN_LNG, 5, false);
        UUID mock = FleetDispatchFixtures.riderOnShift(fleet, "+919800000005", KITCHEN_LAT, KITCHEN_LNG, 5, true);
        UUID stale = FleetDispatchFixtures.riderOnShift(fleet, "+919800000006", KITCHEN_LAT, KITCHEN_LNG, 60, false);
        UUID far = FleetDispatchFixtures.riderOnShift(fleet, "+919800000007", KITCHEN_LAT + 0.08, KITCHEN_LNG, 5, false);
        UUID notListed = FleetDispatchFixtures.riderOnShift(fleet, "+919800000008", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        fleet.db.update("DELETE FROM fleet_schema.test_mode_rider WHERE rider_id = ?", notListed);
        UUID busy = FleetDispatchFixtures.riderOnShift(fleet, "+919800000009", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        fleet.db.update("UPDATE fleet_schema.trip SET rider_id = ?, state = 'PICKED_UP' WHERE id = ?", busy, fleet.trip(UUID.randomUUID()));

        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).isBefore(Instant.now().plusSeconds(11)));

        Map<String, Object> trip = fleet.db.queryForMap("SELECT * FROM fleet_schema.trip WHERE chef_sub_order_id = ?", chefSubOrderId);
        assertThat(trip.get("state")).isEqualTo("SEARCHING");
        assertThat(trip.get("provider")).isEqualTo("CRAVES_FLEET");
        assertThat(trip.get("order_code")).isEqualTo("#0BDE0101");
        assertThat(trip.get("items_count")).isEqualTo(3);
        assertThat(trip.get("customer_first_name")).isEqualTo("Anil");
        assertThat(trip.get("drop_distance_m")).isEqualTo(3500);
        assertThat(fleet.db.queryForObject("SELECT round(EXTRACT(EPOCH FROM deadline_at - opened_at)) FROM fleet_schema.trip_stage "
            + "WHERE trip_id = ? AND seq = 1 AND provider = 'CRAVES_FLEET' AND state = 'OPEN'", Integer.class, trip.get("id"))).isEqualTo(60);
        List<Map<String, Object>> offers = fleet.db.queryForList("SELECT rider_id, pay_paise, pickup_distance_m, drop_distance_m, "
            + "rate_card_version, round(EXTRACT(EPOCH FROM expires_at - offered_at)) AS seconds FROM fleet_schema.trip_offer "
            + "WHERE trip_id = ? AND state = 'ACTIVE' ORDER BY pickup_distance_m", trip.get("id"));
        assertThat(offers).extracting(offer -> offer.get("rider_id")).containsExactly(nearest, second, third);
        assertThat(offers).allSatisfy(offer -> {
            assertThat(offer.get("seconds")).isEqualTo(new java.math.BigDecimal("40"));
            assertThat(offer.get("rate_card_version")).isEqualTo("2026-10-v1");
            assertThat(offer.get("drop_distance_m")).isEqualTo(3500);
        });
        // 111 m x 1.3 = 144 m pickup: inside the free km, so 4000 base + 1350 drop km.
        assertThat(offers.get(0).get("pay_paise")).isEqualTo(5350L);
        ArgumentCaptor<String> pushed = ArgumentCaptor.forClass(String.class);
        verify(push, timeout(2000)).offer(eq("fcm-+919800000001"), org.mockito.ArgumentMatchers.any(), pushed.capture(), eq("New order: ₹53.50"),
            eq("Madhapur to Kondapur"), anyInt());
        // The push carries the rider-v1 Offer from the same mapping as /locations.
        JsonNode rung = json.readTree(pushed.getValue());
        assertThat(rung.fieldNames()).toIterable().containsExactlyInAnyOrder("offerId", "tripId", "expiresAt", "expiresInSec", "payPaise",
            "pickupDistanceM", "dropDistanceM", "kitchenArea", "customerLocality", "estMinutes", "itemsCount", "payLines", "reason",
            "kitchenName", "kitchenAt", "customerAreaAt");
        // Why this rider (Phase 4): today's rules, nearest first, three at once, in one round; four free riders were considered.
        assertThat(json.treeToValue(rung.get("reason"), Map.class))
            .isEqualTo(Map.of("rule", "NEAREST", "place", 1, "riders", 4, "atOnce", 3, "round", 1));
        assertThat(rung.get("tripId").asText()).isEqualTo(trip.get("id").toString());
        assertThat(rung.get("expiresInSec").asLong()).isBetween(35L, 40L);
        assertThat(rung.get("payPaise").asLong()).isEqualTo(5350L);
        assertThat(rung.get("itemsCount").asInt()).isEqualTo(3);
        assertThat(rung.get("estMinutes").asInt()).isEqualTo(FleetTripModels.estMinutes(rung.get("pickupDistanceM").asInt(), 3500));
        assertThat(rung.get("payLines").get(0).get("label").asText()).isEqualTo("base");
        assertThat(List.of(fourth, mock, stale, far, notListed, busy)).doesNotContainAnyElementsOf(
            offers.stream().map(offer -> (UUID) offer.get("rider_id")).toList());
    }

    /** P3-06: with road ranking on, the offers go to the nearest by road among the five nearest; pay keeps the straight line. */
    @Test
    void roadRankingOffersTheRidersNearestByRoadAndPaysByTheStraightLine() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID acrossTheRiver = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID second = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.002, KITCHEN_LNG, 5, false);
        UUID third = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.003, KITCHEN_LNG, 5, false);
        UUID fourth = FleetDispatchFixtures.riderOnShift(fleet, "+919800000004", KITCHEN_LAT + 0.004, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000005", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000006", KITCHEN_LAT + 0.006, KITCHEN_LNG, 5, false);
        when(roads.meters(eq(KITCHEN_LAT + 0.001), eq(KITCHEN_LNG), anyDouble(), anyDouble())).thenReturn(9000);
        FleetDispatcher ranking = new FleetDispatcher(fleet.db, fleet.transactions, new FleetPolicyStore(fleet.db, json),
            new FleetTestMode(fleet.db, FleetDatabase.properties(true)), roads, push, json, true);

        assertThatThrownBy(() -> ranking.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);

        List<Map<String, Object>> offers = fleet.db.queryForList("SELECT o.rider_id, o.pickup_distance_m FROM fleet_schema.trip_offer o "
            + "JOIN fleet_schema.trip t ON t.id = o.trip_id WHERE t.chef_sub_order_id = ? ORDER BY o.pickup_distance_m", chefSubOrderId);
        assertThat(offers).extracting(offer -> offer.get("rider_id")).containsExactly(second, third, fourth).doesNotContain(acrossTheRiver);
        assertThat(offers).extracting(offer -> (Integer) offer.get("pickup_distance_m")).as("straight line × the detour, as the terms say")
            .allSatisfy(metres -> assertThat(metres).isLessThan(1000));
        verify(roads, times(6)).meters(anyDouble(), anyDouble(), anyDouble(), anyDouble()); // the drop, then the five nearest
    }

    /**
     * Online is the heartbeat, not the fix (BLUEPRINT A1): a phone that called 5 s ago with a 2-minute-old fix is offered the
     * order; one whose last call was 46 s ago is not, however fresh its fix; nor is one whose newest fix is over 3 minutes old.
     */
    @Test
    void theHeartbeatDecidesWhoIsOnlineAndTheFixMustBeUnderThreeMinutesOld() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID calling = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 120, false);
        FleetDispatchFixtures.seen(fleet.db, calling, 5);
        UUID quiet = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.seen(fleet.db, quiet, 46);
        UUID oldFix = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT, KITCHEN_LNG, 190, false);
        FleetDispatchFixtures.seen(fleet.db, oldFix, 5);

        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(fleet.db.queryForList("SELECT rider_id FROM fleet_schema.trip_offer WHERE state = 'ACTIVE'", UUID.class))
            .containsExactly(calling);
    }

    /** Blueprint A9: a phone that can't ring (notifications off) gets no offer, and is offered again once it can. */
    @Test
    void aPhoneThatCannotRingGetsNoOfferUntilItCan() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID silenced = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        fleet.db.update("UPDATE fleet_schema.rider_shift SET can_ring = false WHERE rider_id = ?", silenced);
        assertThat(dispatcher.run(command, () -> OptionalLong.of(9000), true)).as("nobody to ring: the next courier at once").isEmpty();
        assertThat(count("fleet_schema.trip_offer")).isZero();

        UUID chefSubOrder = UUID.fromString("0bde0102-1111-4111-8111-111111111111");
        FleetDispatchFixtures.kitchen(fleet.db, chefSubOrder, true);
        fleet.db.update("UPDATE fleet_schema.rider_shift SET can_ring = true WHERE rider_id = ?", silenced);
        assertThatThrownBy(() -> dispatcher.run(FleetDispatchFixtures.command(chefSubOrder), () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(fleet.db.queryForList("SELECT rider_id FROM fleet_schema.trip_offer WHERE state = 'ACTIVE'", UUID.class)).containsExactly(silenced);
    }

    /** Push results are stored on each offer (blueprint A5): SENT, or NO_TOKEN for a phone without a push token. */
    @Test
    void eachOffersPushResultIsStored() throws Exception {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID ringing = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID tokenless = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.002, KITCHEN_LNG, 5, false);
        fleet.db.update("UPDATE fleet_schema.rider_device SET fcm_token = NULL WHERE rider_id = ?", tokenless);

        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);

        Map<UUID, String> results = new java.util.HashMap<>();
        for (long until = System.currentTimeMillis() + 5000; results.size() < 2 && System.currentTimeMillis() < until; Thread.sleep(50)) {
            results.clear();
            for (Map<String, Object> row : fleet.db.queryForList("SELECT rider_id, push_result FROM fleet_schema.trip_offer WHERE pushed_at IS NOT NULL")) {
                results.put((UUID) row.get("rider_id"), (String) row.get("push_result"));
            }
        }
        assertThat(results).containsEntry(ringing, "SENT").containsEntry(tokenless, "NO_TOKEN");
    }

    @Test
    void aRiderWhoGoesOfflineWhileTheQuotesComeBackGetsNoOfferAndAShiftPastItsTwelveHoursIsNotOffered() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID leaving = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        UUID expired = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        fleet.db.update("UPDATE fleet_schema.rider_shift SET credential_expires_at = now() - INTERVAL '1 second' WHERE rider_id = ?", expired);

        assertThat(dispatcher.run(command, () -> {
            fleet.db.update("UPDATE fleet_schema.rider_shift SET ended_at = now(), credential_revoked_at = now() WHERE rider_id = ?", leaving);
            return OptionalLong.of(9000);
        }, true)).as("nobody is left to ring, so Borzo comes next at once").isEmpty();

        assertThat(count("fleet_schema.trip_offer")).isZero();
        assertThat(fleet.db.queryForList("SELECT provider || ':' || state || ':' || COALESCE(outcome, '') FROM fleet_schema.trip_stage ORDER BY seq",
            String.class)).containsExactly("CRAVES_FLEET:CLOSED:RIDERS_BUSY", "BORZO:OPEN:");
        verifyNoInteractions(push);
    }

    @Test
    void theFleetStageClosesAtItsDeadlineBeforeBorzoStartsAndOnlyOnce() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        UUID trip = fleet.db.queryForObject("SELECT id FROM fleet_schema.trip WHERE chef_sub_order_id = ?", UUID.class, chefSubOrderId);
        fleet.db.update("UPDATE fleet_schema.trip_stage SET opened_at = now() - INTERVAL '61 seconds', deadline_at = now() - INTERVAL '1 second' "
            + "WHERE trip_id = ?", trip);

        assertThat(dispatcher.run(command, OptionalLong::empty, true)).as("closed: Borzo and Pidge carry on").isEmpty();

        assertThat(fleet.db.queryForList("SELECT provider || ':' || state || ':' || COALESCE(outcome, '') FROM fleet_schema.trip_stage "
            + "WHERE trip_id = ? ORDER BY seq", String.class, trip)).containsExactly("CRAVES_FLEET:CLOSED:NO_ACCEPT", "BORZO:OPEN:");
        assertThat(fleet.db.queryForList("SELECT state FROM fleet_schema.trip_offer WHERE trip_id = ?", String.class, trip))
            .containsOnly("WITHDRAWN");
        assertThat(fleet.db.queryForObject("SELECT provider FROM fleet_schema.trip WHERE id = ?", String.class, trip)).isEqualTo("BORZO");
        assertThat(dispatcher.closeFleetStage(trip, "NO_ACCEPT", true, 600)).as("each stage advances once").isFalse();
        assertThat(dispatcher.run(command, OptionalLong::empty, true)).isEmpty();
        assertThat(count("fleet_schema.trip_stage")).isEqualTo(2);
    }

    @Test
    void whenEveryRiderDeclinesTheStageClosesEarlyAndPidgeIsNextWithoutBorzo() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, false))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now()");

        assertThat(dispatcher.run(command, OptionalLong::empty, false)).isEmpty();
        assertThat(fleet.db.queryForList("SELECT provider || ':' || COALESCE(outcome, '') || ':' || "
            + "round(EXTRACT(EPOCH FROM deadline_at - opened_at)) FROM fleet_schema.trip_stage ORDER BY seq", String.class))
            .containsExactly("CRAVES_FLEET:ALL_DECLINED_OR_EXPIRED:60", "PIDGE::600");
    }

    @Test
    void theCostGuardLeavesTheOrderToCouriersWithTheChainRecorded() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        // 5350 pay + 500 overhead > 3000 quote + 1000 premium
        assertThat(dispatcher.run(command, () -> OptionalLong.of(3000), true)).isEmpty();
        assertThat(count("fleet_schema.trip_offer")).isZero();
        assertThat(fleet.db.queryForList("SELECT provider || ':' || state || ':' || COALESCE(outcome, '') FROM fleet_schema.trip_stage "
            + "ORDER BY seq", String.class)).containsExactly("CRAVES_FLEET:CLOSED:COST_GUARD", "BORZO:OPEN:");
    }

    @Test
    void testModeTouchesOnlyAllowListedKitchens() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        UUID other = UUID.randomUUID();
        FleetDispatchFixtures.kitchen(fleet.db, other, false);
        assertThat(dispatcher.run(FleetDispatchFixtures.command(other), OptionalLong::empty, true)).isEmpty();
        assertThat(dispatcher.run(FleetDispatchFixtures.command(UUID.randomUUID()), OptionalLong::empty, true))
            .as("no checkout quote: the chef is unknown").isEmpty();
        assertThat(count("fleet_schema.trip")).isZero();
    }

    @Test
    void theChefsReadyTimeIsKeptEvenBeforeTheTripStarts() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        Instant ready = Instant.parse("2026-11-10T13:05:00Z");
        dispatcher.chefReady(chefSubOrderId, ready);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        dispatcher.chefReady(chefSubOrderId, ready.plusSeconds(60));
        assertThat(fleet.db.queryForObject("SELECT chef_ready_at FROM fleet_schema.trip WHERE chef_sub_order_id = ?", java.sql.Timestamp.class,
            chefSubOrderId).toInstant()).as("the first ready time counts").isEqualTo(ready);
    }

    @Test
    void theOrderCodeIsTheFirstEightCharactersTheChefAndCustomerSee() {
        assertThat(FleetDispatcher.orderCode(UUID.fromString("0bde0101-aaaa-4bbb-8ccc-dddddddddddd"))).isEqualTo("#0BDE0101");
        assertThat(FleetTripModels.estMinutes(1800, 3500)).isEqualTo(21);
    }

    /** Phase 4: one rider at a time, in rounds while the stage lasts; nobody is offered twice; rounds stop at the policy's. */
    @Test
    void oneRiderAtATimeHearsOfTheOrderInRoundsUntilTheRoundsRunOut() {
        fairPolicy(0);
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID second = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        UUID third = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.010, KITCHEN_LNG, 5, false);
        UUID fourth = FleetDispatchFixtures.riderOnShift(fleet, "+919800000004", KITCHEN_LAT + 0.015, KITCHEN_LNG, 5, false);

        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("looks again soon, to send the next round").isBefore(Instant.now().plusSeconds(6)));
        assertThat(activeOffers()).containsExactly(nearest);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true)).as("still deciding: no second round yet")
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(count("fleet_schema.trip_offer")).isOne();

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", nearest);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("a decline costs nothing; the next rider hears").containsExactly(second);
        // Each round ranks the riders not yet asked: the second-nearest is now first of the three left.
        assertThat(reason(second)).containsEntry("place", 1).containsEntry("riders", 3).containsEntry("round", 2).containsEntry("atOnce", 1);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET offered_at = now() - INTERVAL '30 seconds', expires_at = now() - INTERVAL '1 second' "
            + "WHERE rider_id = ?", second);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(third);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", third);
        assertThat(dispatcher.run(command, () -> OptionalLong.of(9000), true)).as("three rounds, then Borzo").isEmpty();
        assertThat(fleet.db.queryForList("SELECT rider_id FROM fleet_schema.trip_offer", UUID.class)).doesNotContain(fourth).hasSize(3);
        assertThat(fleet.db.queryForObject("SELECT provider FROM fleet_schema.trip WHERE chef_sub_order_id = ?", String.class, chefSubOrderId))
            .isEqualTo("BORZO");
    }

    /** R16 17: round 1's courier quote is kept on the trip, and every later round's cost guard reuses it. */
    @Test
    void theCouriersAreAskedForOneQuotePerOrderNotOnePerRound() {
        fairPolicy(0);
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        AtomicInteger quotes = new AtomicInteger();
        Supplier<OptionalLong> couriers = () -> {
            quotes.incrementAndGet();
            return OptionalLong.of(9000);
        };

        assertThatThrownBy(() -> dispatcher.run(command, couriers, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", nearest);
        assertThatThrownBy(() -> dispatcher.run(command, couriers, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);

        assertThat(count("fleet_schema.trip_offer")).as("two rounds went out").isEqualTo(2);
        assertThat(quotes.get()).as("one quote, asked for round 1").isEqualTo(1);
        assertThat(fleet.db.queryForObject("SELECT courier_quote_paise FROM fleet_schema.trip WHERE chef_sub_order_id = ?", Long.class,
            chefSubOrderId)).isEqualTo(9000L);
    }

    /** R16 17: two workers asking for a later round's quote at once both decide with the one stored first, never their own. */
    @Test
    void aWorkerThatLosesTheQuoteRaceDecidesWithTheQuoteStoredFirst() {
        fairPolicy(0);
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).as("round 1 without a quote: none is kept")
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", nearest);

        // While this worker asks the couriers (9000), another stores the quote it got (3000: too low for any rider's pay).
        assertThat(dispatcher.run(command, () -> {
            fleet.db.update("UPDATE fleet_schema.trip SET courier_quote_paise = 3000 WHERE chef_sub_order_id = ?", chefSubOrderId);
            return OptionalLong.of(9000);
        }, true)).as("decided with 3000: the cost guard leaves the order to Borzo").isEmpty();

        assertThat(count("fleet_schema.trip_offer")).as("no second round").isOne();
        assertThat(fleet.db.queryForObject("SELECT courier_quote_paise FROM fleet_schema.trip WHERE chef_sub_order_id = ?", Long.class,
            chefSubOrderId)).isEqualTo(3000L);
    }

    /**
     * Phase 4 fair turns: within the band, the rider who has earned the least per online hour today hears first, then the
     * next; a rider outside the band waits for the riders inside it. Declines change nothing.
     */
    @Test
    void fairTurnsGoFirstToTheRiderWhoHasEarnedLeastPerOnlineHourToday() {
        FleetDatabase.assumeTodayIsHoursOld(4);
        fairPolicy(1500);
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID behind = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        UUID outside = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.020, KITCHEN_LNG, 5, false);
        day(nearest, 30000, 60);  // ₹300 in an hour online
        day(behind, 0, 120);      // nothing in two hours
        day(outside, 0, 180);

        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(behind);
        assertThat(reason(behind)).containsEntry("rule", "FAIR").containsEntry("place", 1).containsEntry("riders", 3)
            .containsEntry("bandM", 1500).containsEntry("bandRiders", 2).containsEntry("earnedPerHourPaise", 0);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", behind);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("the band before the rider outside it").containsExactly(nearest);
        assertThat(reason(nearest)).containsEntry("rule", "FAIR").containsEntry("place", 1).containsEntry("round", 2);
        assertThat(((Number) reason(nearest).get("earnedPerHourPaise")).longValue()).as("₹300 over an hour and a few seconds").isBetween(29_900L, 30_000L);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", nearest);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(outside);
        // Each round draws the band again around the nearest rider not yet asked: the last rider is now its only one.
        assertThat(reason(outside)).containsEntry("place", 1).containsEntry("riders", 1).containsEntry("bandRiders", 1).containsEntry("round", 3);
    }

    /**
     * A band's standings are read in one statement, and are each rider's own figures, as the three statements a rider gave
     * them before: today's pay as Home totals it (RANGE_TOTAL_SQL), available online seconds (ONLINE_SECONDS_SQL), and when
     * they last became free.
     */
    @Test
    void aBandsStandingsReadTogetherAreEachRidersOwnFigures() {
        FleetDatabase.assumeTodayIsHoursOld(4);
        UUID earner = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        UUID rested = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        UUID fresh = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        UUID back = FleetDispatchFixtures.riderOnShift(fleet, "+919800000004", KITCHEN_LAT, KITCHEN_LNG, 5, false);
        day(earner, 30000, 180);
        day(earner, 12000, 180);
        // Pay finalised two days ago is not today's.
        UUID oldTrip = fleet.trip(UUID.randomUUID());
        fleet.db.update("UPDATE fleet_schema.trip SET rider_id = ?, state = 'DELIVERED', finished_at = now() - INTERVAL '2 days', "
            + "pay_finalized_at = now() - INTERVAL '2 days' WHERE id = ?", earner, oldTrip);
        fleet.db.update("INSERT INTO fleet_schema.rider_earning (id, rider_id, trip_id, component, revision, business_key, gross_paise, "
            + "withheld_paise, net_paise, rate_card_version, withdrawable_at) VALUES (?, ?, ?, 'base', 1, ?, 99900, 0, 99900, '2026-10-v1', now())",
            UUID.randomUUID(), earner, oldTrip, "fleet-trip-pay/" + oldTrip + "/base/1");
        day(rested, 5000, 120);
        FleetDispatchFixtures.onBreak(fleet.db, rested, 40, -20);
        day(fresh, 0, 10);
        day(back, 0, 30);
        // An earlier shift today, ended: its hour counts as online, its start is not when they became free.
        fleet.db.update("INSERT INTO fleet_schema.rider_shift (id, rider_id, credential_hash, credential_expires_at, started_at, ended_at, "
            + "last_seen_at) VALUES (?, ?, ?, now() + INTERVAL '8 hours', now() - INTERVAL '3 hours', now() - INTERVAL '2 hours', "
            + "now() - INTERVAL '2 hours')", UUID.randomUUID(), back, "e".repeat(64));

        List<FleetDispatcher.Candidate> band = dispatcher.fair(Stream.of(earner, rested, fresh, back)
            .map(rider -> new FleetDispatcher.Candidate(rider, 100, KITCHEN_LAT, KITCHEN_LNG, 100, null, null)).toList(), 1500);

        assertThat(band).hasSize(4);
        FleetEarnings.Window today = FleetEarnings.window("today", Instant.now());
        Timestamp from = Timestamp.from(today.from());
        Timestamp to = Timestamp.from(today.to());
        for (FleetDispatcher.Candidate rider : band) {
            UUID id = rider.riderId();
            assertThat(rider.standing().earnedPaise()).isEqualTo(fleet.db.queryForObject(FleetEarnings.RANGE_TOTAL_SQL,
                (row, n) -> row.getLong("paise"), id, from, to));
            assertThat(rider.standing().onlineSeconds()).as("a second or two later")
                .isCloseTo(fleet.db.queryForObject(FleetEarnings.ONLINE_SECONDS_SQL, Long.class, from, to, id), org.assertj.core.data.Offset.offset(2L));
            assertThat(rider.standing().freeSince()).isEqualTo(fleet.db.queryForObject("""
                SELECT GREATEST((SELECT MAX(s.started_at) FROM fleet_schema.rider_shift s WHERE s.rider_id = ? AND s.ended_at IS NULL),
                                (SELECT MAX(t.finished_at) FROM fleet_schema.trip t WHERE t.rider_id = ?),
                                (SELECT MAX(b.ends_at) FROM fleet_schema.rider_break b JOIN fleet_schema.rider_shift s ON s.id = b.shift_id
                                 WHERE s.rider_id = ? AND s.ended_at IS NULL AND b.ends_at <= now()))""",
                Timestamp.class, id, id, id).toInstant());
        }
        Map<UUID, FleetDispatcher.Standing> standings = new java.util.HashMap<>();
        band.forEach(rider -> standings.put(rider.riderId(), rider.standing()));
        assertThat(standings.get(earner).earnedPaise()).as("two trips today, not the one two days ago").isEqualTo(42000);
        assertThat(standings.get(rested).earnedPaise()).isEqualTo(5000);
        assertThat(standings.get(rested).onlineSeconds()).as("two hours less a 20 minute break").isBetween(5990L, 6010L);
        assertThat(standings.get(rested).freeSince()).as("since their break ended").isBetween(Instant.now().minusSeconds(1210), Instant.now().minusSeconds(1190));
        assertThat(standings.get(fresh).earnedPaise()).isZero();
        assertThat(standings.get(fresh).onlineSeconds()).isBetween(595L, 610L);
        assertThat(standings.get(back).onlineSeconds()).as("this shift's half hour and the earlier hour").isBetween(5390L, 5410L);
        assertThat(standings.get(back).freeSince()).as("since this shift began").isBetween(Instant.now().minusSeconds(1810), Instant.now().minusSeconds(1790));
        assertThat(band.stream().map(FleetDispatcher.Candidate::riderId)).as("least pay per online hour first, then free the longest")
            .containsExactly(back, fresh, rested, earner);
    }

    /** Equal earnings go to the rider who has waited longest for an order; a break is not waiting. */
    @Test
    void equalEarningsGoToTheRiderFreeTheLongest() {
        FleetDatabase.assumeTodayIsHoursOld(2);
        fairPolicy(1500);
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID waiting = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        UUID rested = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.008, KITCHEN_LNG, 5, false);
        day(nearest, 0, 20);
        day(waiting, 0, 50);
        day(rested, 0, 80);
        FleetDispatchFixtures.onBreak(fleet.db, rested, 40, -1);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("online 80 minutes, but back from a break a minute ago").containsExactly(waiting);
        assertThat((Integer) reason(waiting).get("freeMinutes")).isBetween(49, 50);
    }

    /** A worker that found no offer open never withdraws a round another worker sent meanwhile: it closes under the stage lock. */
    @Test
    void theStageIsNeverClosedUnderARoundJustSent() {
        fairPolicy(0);
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        UUID trip = fleet.db.queryForObject("SELECT id FROM fleet_schema.trip WHERE chef_sub_order_id = ?", UUID.class, chefSubOrderId);
        DispatchPolicy policy = new FleetPolicyStore(fleet.db, json).currentDispatchPolicy().orElseThrow();

        assertThatThrownBy(() -> dispatcher.closeUnlessDeciding(trip, "ALL_DECLINED_OR_EXPIRED", true, policy))
            .as("the round is ringing").isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(nearest);
        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", nearest);
        assertThat(dispatcher.closeUnlessDeciding(trip, "ALL_DECLINED_OR_EXPIRED", true, policy)).isTrue();
        assertThat(fleet.db.queryForList("SELECT provider || ':' || state || ':' || COALESCE(outcome, '') FROM fleet_schema.trip_stage "
            + "WHERE trip_id = ? ORDER BY seq", String.class, trip)).containsExactly("CRAVES_FLEET:CLOSED:ALL_DECLINED_OR_EXPIRED", "BORZO:OPEN:");
    }

    /** A round goes out only with its riders' full time to decide before the stage ends: nobody is cut short, and Borzo is next. */
    @Test
    void aRoundThatCannotRunItsFullTimeIsNotSent() {
        fairPolicy(0);
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", nearest);
        fleet.db.update("UPDATE fleet_schema.trip_stage SET deadline_at = now() + INTERVAL '15 seconds' WHERE provider = 'CRAVES_FLEET'");

        assertThat(dispatcher.run(command, () -> OptionalLong.of(9000), true)).as("15 s left, 20 s to decide: Borzo now").isEmpty();
        assertThat(count("fleet_schema.trip_offer")).isOne();
        assertThat(fleet.db.queryForList("SELECT provider || ':' || state || ':' || COALESCE(outcome, '') FROM fleet_schema.trip_stage "
            + "ORDER BY seq", String.class)).containsExactly("CRAVES_FLEET:CLOSED:ALL_DECLINED_OR_EXPIRED", "BORZO:OPEN:");
    }

    /** With rounds, a chosen rider who goes offline while the quotes come back doesn't send the order to Borzo: the next look asks the next rider. */
    @Test
    void withRoundsTheOrderWaitsForTheNextRiderWhenTheOneChosenGoesOffline() {
        fairPolicy(0);
        UUID leaving = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID staying = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, () -> {
            fleet.db.update("UPDATE fleet_schema.rider_shift SET ended_at = now(), credential_revoked_at = now() WHERE rider_id = ?", leaving);
            return OptionalLong.of(9000);
        }, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(count("fleet_schema.trip_offer")).isZero();
        assertThat(fleet.db.queryForList("SELECT provider || ':' || state FROM fleet_schema.trip_stage", String.class))
            .containsExactly("CRAVES_FLEET:OPEN");

        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(staying);
        assertThat(reason(staying)).containsEntry("round", 1).containsEntry("place", 1);
    }

    /**
     * The owner's rule of 11 Nov 2026 (a policy with no limit on rounds): one rider at a time with 20 s each, the same riders
     * again once all nearby were asked, never the same rider about the same order within 25 s (their 20 s and one look more),
     * no cost guard, and only the deadline hands the order to Borzo.
     */
    @Test
    void withNoLimitOnRoundsRidersAreAskedInTurnAgainAndAgainUntilTheStageEnds() {
        ridersFirst();
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID second = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        AtomicInteger quotes = new AtomicInteger();
        // A quote the cost guard would turn every rider down for (5350 pay + 500 > 3000 + 1000), were it asked for.
        Supplier<OptionalLong> couriers = () -> {
            quotes.incrementAndGet();
            return OptionalLong.of(3000);
        };

        assertThatThrownBy(() -> dispatcher.run(command, couriers, true))
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("looks again soon").isBefore(Instant.now().plusSeconds(6)));
        assertThat(activeOffers()).containsExactly(nearest);
        assertThat(fleet.db.queryForObject("SELECT round(EXTRACT(EPOCH FROM expires_at - offered_at)) FROM fleet_schema.trip_offer",
            Integer.class)).as("20 s to accept").isEqualTo(20);
        assertThat(fleet.db.queryForObject("SELECT round(EXTRACT(EPOCH FROM deadline_at - opened_at)) FROM fleet_schema.trip_stage",
            Integer.class)).as("5 minutes with Craves riders").isEqualTo(300);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", nearest);
        assertThatThrownBy(() -> dispatcher.run(command, couriers, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("a decline: the next rider hears at once").containsExactly(second);
        assertThat(reason(second)).containsEntry("round", 2).containsEntry("atOnce", 1);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", second);
        assertThatThrownBy(() -> dispatcher.run(command, couriers, true)).as("both were asked in the last 25 s: the order waits")
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).isEmpty();
        assertThat(stages()).as("riders keep the order").containsExactly("CRAVES_FLEET:OPEN:");

        secondsPass(21, nearest);
        assertThatThrownBy(() -> dispatcher.run(command, couriers, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("their 20 s are over, but not the look that lets another order ask them").isEmpty();
        secondsPass(5, nearest);
        assertThatThrownBy(() -> dispatcher.run(command, couriers, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("26 s after their first offer, the same rider is asked again").containsExactly(nearest);
        assertThat(reason(nearest)).containsEntry("round", 3);

        secondsPass(26, null);
        assertThatThrownBy(() -> dispatcher.run(command, couriers, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("asked once, so before the nearer rider who was asked twice").containsExactly(second);
        secondsPass(26, null);
        assertThatThrownBy(() -> dispatcher.run(command, couriers, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("asked as often: nearest first").containsExactly(nearest);
        secondsPass(26, null);
        assertThatThrownBy(() -> dispatcher.run(command, couriers, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(second);
        assertThat(reason(second)).as("no limit on rounds").containsEntry("round", 6);

        fleet.db.update("UPDATE fleet_schema.trip_stage SET opened_at = now() - INTERVAL '301 seconds', deadline_at = now() - INTERVAL '1 second'");
        assertThat(dispatcher.run(command, couriers, true)).as("the 5 minutes are up: Borzo").isEmpty();
        assertThat(stages()).containsExactly("CRAVES_FLEET:CLOSED:NO_ACCEPT", "BORZO:OPEN:");
        assertThat(fleet.db.queryForList("SELECT DISTINCT state FROM fleet_schema.trip_offer", String.class)).doesNotContain("ACTIVE");
        assertThat(fleet.db.queryForObject("SELECT provider FROM fleet_schema.trip WHERE chef_sub_order_id = ?", String.class, chefSubOrderId))
            .isEqualTo("BORZO");
        assertThat(quotes.get()).as("no cost guard: the couriers were never asked for a quote").isZero();
        assertThat(fleet.db.queryForObject("SELECT courier_quote_paise FROM fleet_schema.trip WHERE chef_sub_order_id = ?", Long.class,
            chefSubOrderId)).isNull();
    }

    /**
     * With no limit on rounds an order with nobody to ask still waits out the stage: a rider who comes online hears of it,
     * no offer goes out that could not run its 20 s, and Borzo or Pidge is next only at the deadline.
     */
    @Test
    void withNoLimitOnRoundsAnOrderWithNobodyToAskWaitsForARiderUntilTheStageEnds() {
        ridersFirst();
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, false))
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("looks again soon").isBefore(Instant.now().plusSeconds(6)));
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, false)).as("still nobody: it goes on waiting")
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(count("fleet_schema.trip_offer")).isZero();
        assertThat(stages()).containsExactly("CRAVES_FLEET:OPEN:");
        assertThat(fleet.db.queryForObject("SELECT round(EXTRACT(EPOCH FROM deadline_at - opened_at)) FROM fleet_schema.trip_stage",
            Integer.class)).isEqualTo(300);

        UUID late = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, false)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("a rider who came online meanwhile").containsExactly(late);
        assertThat(reason(late)).containsEntry("round", 1);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", late);
        secondsPass(26, null);
        fleet.db.update("UPDATE fleet_schema.trip_stage SET deadline_at = now() + INTERVAL '15 seconds'");
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, false)).as("15 s left, 20 s to accept: nobody is asked, and it waits")
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).isBefore(Instant.now().plusSeconds(6)));
        assertThat(count("fleet_schema.trip_offer")).isOne();
        assertThat(stages()).containsExactly("CRAVES_FLEET:OPEN:");

        fleet.db.update("UPDATE fleet_schema.trip_stage SET opened_at = now() - INTERVAL '301 seconds', deadline_at = now() - INTERVAL '1 second'");
        assertThat(dispatcher.run(command, OptionalLong::empty, false)).isEmpty();
        assertThat(stages()).as("without Borzo, Pidge is next").containsExactly("CRAVES_FLEET:CLOSED:NO_ACCEPT", "PIDGE:OPEN:");
    }

    /**
     * The no-supply fast path (CRAVES_FLEET_NO_SUPPLY_FAST_PATH_ENABLED): off, an order with no rider in range waits out its
     * stage; on, it goes to Borzo once the stage is the settle time old. A rider out of range, one whose phone stopped
     * calling 3 minutes ago and one test mode leaves out are not in range.
     */
    @Test
    void withTheNoSupplyFastPathOnAnOrderWithNoRiderInRangeGoesToBorzoAfterTheSettleTime() {
        ridersFirst();
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.06, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.seen(fleet.db, FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false), 200);
        fleet.db.update("DELETE FROM fleet_schema.test_mode_rider WHERE rider_id = ?",
            FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false));
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        stageOpenedAgo(10);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).as("off: it waits for a rider, as before")
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("the usual 5 s check").isAfter(Instant.now().plusSeconds(4)));
        assertThat(stages()).containsExactly("CRAVES_FLEET:OPEN:");

        dispatcher.setNoSupplyFastPath(true, 3);
        assertThat(dispatcher.run(command, OptionalLong::empty, true)).as("on: the courier is next now").isEmpty();
        assertThat(stages()).containsExactly("CRAVES_FLEET:CLOSED:NO_SUPPLY", "BORZO:OPEN:");
        assertThat(fleet.db.queryForObject("SELECT provider FROM fleet_schema.trip", String.class)).isEqualTo("BORZO");
        assertThat(count("fleet_schema.trip_offer")).isZero();
        verifyNoInteractions(push);
    }

    /** The settle time: the order looks again as it ends, closes no sooner, and a rider who came online meanwhile is asked. */
    @Test
    void withTheNoSupplyFastPathOnARiderWhoComesOnlineInTheSettleTimeIsAsked() {
        ridersFirst();
        dispatcher.setNoSupplyFastPath(true, 3);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true))
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("looks again as the settle time ends").isEqualTo(fleet.db.queryForObject(
                    "SELECT opened_at + INTERVAL '3 seconds' FROM fleet_schema.trip_stage", java.sql.Timestamp.class).toInstant()));
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).as("inside the settle time it waits")
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(stages()).containsExactly("CRAVES_FLEET:OPEN:");

        UUID late = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        stageOpenedAgo(3);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(late);
        assertThat(stages()).containsExactly("CRAVES_FLEET:OPEN:");
    }

    /**
     * The fast path never shortens the stage while a rider is in range, though nobody can be asked this moment: on a
     * break, on a trip, last heard from a minute ago with a mock fix, or deciding on another order.
     */
    @Test
    void withTheNoSupplyFastPathOnAnOrderKeepsItsWholeStageWhileAnyRiderIsInRange() {
        ridersFirst();
        dispatcher.setNoSupplyFastPath(true, 3);
        UUID rider = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.onBreak(fleet.db, rider, 5, 20);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        stageOpenedAgo(10);
        stillWaitsForARider("on a break");

        UUID busyTrip = fleet.trip(UUID.randomUUID());
        fleet.db.update("UPDATE fleet_schema.trip SET rider_id = ?, state = 'ASSIGNED' WHERE id = ?", rider, busyTrip);
        fleet.db.update("DELETE FROM fleet_schema.rider_break WHERE rider_id = ?", rider);
        stillWaitsForARider("on a trip");

        FleetDispatchFixtures.fix(fleet.db, rider, KITCHEN_LAT + 0.001, KITCHEN_LNG, 60, true);
        FleetDispatchFixtures.seen(fleet.db, rider, 60);
        fleet.db.update("UPDATE fleet_schema.trip SET state = 'DELIVERED', finished_at = now() WHERE id = ?", busyTrip);
        stillWaitsForARider("heard from a minute ago, with a mock fix");

        UUID otherOrder = UUID.fromString("0bde0202-2222-4222-8222-222222222222");
        FleetDispatchFixtures.kitchen(fleet.db, otherOrder, true);
        FleetDispatchFixtures.fix(fleet.db, rider, KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.seen(fleet.db, rider, 5);
        assertThatThrownBy(() -> dispatcher.run(FleetDispatchFixtures.command(otherOrder), OptionalLong::empty, true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(ordersOffered()).containsExactly(otherOrder);
        stillWaitsForARider("deciding on another order");
        assertThat(fleet.db.queryForObject("SELECT count(*) FROM fleet_schema.trip_offer o JOIN fleet_schema.trip t ON t.id = o.trip_id "
            + "WHERE t.chef_sub_order_id = ?", Integer.class, chefSubOrderId)).isZero();
    }

    /**
     * A rider who has just gone on shift, whose phone has not called yet (no heartbeat, no position), is in range: the
     * order keeps its stage. A shift that never called counts from its start, so after 3 minutes it no longer does.
     */
    @Test
    void withTheNoSupplyFastPathOnARiderJustOnShiftWhosePhoneHasNotCalledYetKeepsTheStage() {
        ridersFirst();
        dispatcher.setNoSupplyFastPath(true, 3);
        UUID rider = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        fleet.db.update("DELETE FROM fleet_schema.rider_position_latest WHERE rider_id = ?", rider);
        fleet.db.update("UPDATE fleet_schema.rider_shift SET last_seen_at = NULL, started_at = now() - INTERVAL '5 seconds' WHERE rider_id = ?", rider);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        stageOpenedAgo(10);
        stillWaitsForARider("on shift 5 s ago, no call yet");
        assertThat(count("fleet_schema.trip_offer")).isZero();

        fleet.db.update("UPDATE fleet_schema.rider_shift SET started_at = now() - INTERVAL '200 seconds' WHERE rider_id = ?", rider);
        assertThat(dispatcher.run(command, OptionalLong::empty, true)).as("never called in over 3 minutes: not in range").isEmpty();
        assertThat(stages()).containsExactly("CRAVES_FLEET:CLOSED:NO_SUPPLY", "BORZO:OPEN:");
    }

    /** "All declined" is not no supply: an order a rider was asked about keeps its whole stage, whoever is in range later. */
    @Test
    void withTheNoSupplyFastPathOnAnOrderARiderWasAskedAboutKeepsItsWholeStage() {
        ridersFirst();
        dispatcher.setNoSupplyFastPath(true, 3);
        UUID only = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", only);
        fleet.db.update("UPDATE fleet_schema.rider_shift SET ended_at = now(), credential_revoked_at = now() WHERE rider_id = ?", only);
        secondsPass(26, null);
        stageOpenedAgo(30);
        stillWaitsForARider("they declined and went offline");
        assertThat(count("fleet_schema.trip_offer")).isOne();

        fleet.db.update("UPDATE fleet_schema.trip_stage SET opened_at = now() - INTERVAL '301 seconds', deadline_at = now() - INTERVAL '1 second'");
        assertThat(dispatcher.run(command, OptionalLong::empty, true)).isEmpty();
        assertThat(stages()).as("only the deadline sends it on").containsExactly("CRAVES_FLEET:CLOSED:NO_ACCEPT", "BORZO:OPEN:");
    }

    /** A policy with a limit on rounds already sends an order with nobody to ask on at once: the fast path changes nothing there. */
    @Test
    void withTheNoSupplyFastPathOnAPolicyWithRoundsEndsAsBefore() {
        oneAtATime();
        dispatcher.setNoSupplyFastPath(true, 3);
        assertThat(dispatcher.run(command, () -> OptionalLong.of(9000), true)).isEmpty();
        assertThat(stages()).containsExactly("CRAVES_FLEET:CLOSED:NO_RIDERS", "BORZO:OPEN:");
    }

    /** The order's fleet stage opened this many seconds earlier. */
    private void stageOpenedAgo(int seconds) {
        fleet.db.update("UPDATE fleet_schema.trip_stage SET opened_at = opened_at - make_interval(secs => ?) WHERE provider = 'CRAVES_FLEET'",
            seconds);
    }

    /** One more look at the order: its fleet stage stays open, and the next look is the usual 5 s away. */
    private void stillWaitsForARider(String why) {
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).as(why)
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).isAfter(Instant.now().plusSeconds(4)));
        assertThat(fleet.db.queryForList("SELECT s.state FROM fleet_schema.trip_stage s JOIN fleet_schema.trip t ON t.id = s.trip_id "
            + "WHERE t.chef_sub_order_id = ?", String.class, chefSubOrderId)).as(why).containsExactly("OPEN");
    }

    /**
     * More orders than riders: a rider whose offer ran out is asked about the same order again only one look (5 s) later,
     * so another order waiting for riders asks them first, and the orders take turns instead of one keeping the rider.
     */
    @Test
    void withNoLimitOnRoundsOrdersWaitingForTheSameRiderTakeTurns() {
        ridersFirst();
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID secondOrder = UUID.fromString("0bde0202-2222-4222-8222-222222222222");
        FleetDispatchFixtures.kitchen(fleet.db, secondOrder, true);
        DeliveryCommandMessage second = FleetDispatchFixtures.command(secondOrder);

        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThatThrownBy(() -> dispatcher.run(second, OptionalLong::empty, true)).as("the only rider is deciding on the first order: it waits")
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(ordersOffered()).containsExactly(chefSubOrderId);

        secondsPass(21, null);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).as("its offer ran out a second ago: not the same rider yet")
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(ordersOffered()).isEmpty();
        assertThatThrownBy(() -> dispatcher.run(second, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(ordersOffered()).as("the order that was waiting asks the rider next").containsExactly(secondOrder);

        secondsPass(21, null);
        assertThatThrownBy(() -> dispatcher.run(second, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(ordersOffered()).as("and now the second order leaves the rider to the first").isEmpty();
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(ordersOffered()).containsExactly(chefSubOrderId);
        assertThat(fleet.db.queryForObject("SELECT max(round) FROM fleet_schema.trip_offer o JOIN fleet_schema.trip t ON t.id = o.trip_id "
            + "WHERE t.chef_sub_order_id = ?", Integer.class, chefSubOrderId)).isEqualTo(2);
    }

    /**
     * A look no longer marks every order's run-out offers EXPIRED under its own lock; the dispatch tick does that for all
     * (FleetDispatchJobs.expireOffers). Until it has, an offer that ran out is over all the same: its rider is free for
     * another order, it holds up no round and is not rung again. A look marks only its own trip's and its riders' offers.
     */
    @Test
    void anOfferThatRanOutIsOverBeforeTheTickMarksItAndALookMarksOnlyItsOwn() {
        ridersFirst();
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID second = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        UUID otherOrder = UUID.fromString("0bde0202-2222-4222-8222-222222222222");
        FleetDispatchFixtures.kitchen(fleet.db, otherOrder, true);
        DeliveryCommandMessage other = FleetDispatchFixtures.command(otherOrder);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        secondsPass(21, nearest);
        assertThat(offerStates(chefSubOrderId)).as("ran out a second ago; the tick has not run").containsExactly("ACTIVE");

        assertThatThrownBy(() -> dispatcher.run(other, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(ordersOffered()).as("a new order asks the rider whose offer ran out").containsExactly(otherOrder);
        assertThat(activeOffers()).containsExactly(nearest);
        assertThat(offerStates(chefSubOrderId)).as("the place it held is given up as the rider is asked").containsExactly("EXPIRED");

        secondsPass(21, nearest);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("the first order's next round: the rider it has not asked").containsExactly(second);
        assertThat(offerStates(chefSubOrderId)).containsExactly("EXPIRED", "ACTIVE");
        assertThat(offerStates(otherOrder)).as("another order's offer to another rider is left to the tick").containsExactly("ACTIVE");
        verify(push, org.mockito.Mockito.after(500).times(1)).offer(eq("fcm-+919800000002"), org.mockito.ArgumentMatchers.any(), anyString(),
            anyString(), anyString(), anyInt());
        verify(push, times(2).description("once for each order, never again for an offer that ran out")).offer(eq("fcm-+919800000001"),
            org.mockito.ArgumentMatchers.any(), anyString(), anyString(), anyString(), anyInt());
    }

    /** The emergency stop still works at once: with dispatch off, an order waiting for riders goes on to Borzo. */
    @Test
    void anEmergencyStopSendsAnOrderWaitingForRidersOnToBorzo() {
        ridersFirst();
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        fleet.db.update("INSERT INTO fleet_schema.dispatch_policy (version, status, effective_from, published_at, mode, offer_seconds, "
            + "fleet_stage_seconds, radius_m, ranges, offers_at_once, offer_rounds, fair_band_m) VALUES ('2026-09-v10', 'PUBLISHED', now(), "
            + "now(), 'off', 20, 300, 5000, '{}', 1, 0, 0)");

        assertThat(dispatcher.run(command, OptionalLong::empty, true)).isEmpty();
        assertThat(stages()).containsExactly("CRAVES_FLEET:CLOSED:ALL_DECLINED_OR_EXPIRED", "BORZO:OPEN:");
    }

    /**
     * Next rider at once, a decline: from the rider's decline to the next rider's phone being rung takes under a second,
     * where the order's own next look was 5 s away. The decline's Service Bus message (DeliveryCommandWake) is run here as
     * DeliveryCommandWorker runs it: claim the command if it is due, ask the fleet stage, store the wait.
     */
    @Test
    void afterADeclineTheNextRiderRingsWithinASecond() throws Exception {
        ridersFirst();
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        Map<String, Long> rang = new ConcurrentHashMap<>();
        when(push.offer(anyString(), org.mockito.ArgumentMatchers.any(), anyString(), anyString(), anyString(), anyInt())).thenAnswer(ring -> {
            rang.putIfAbsent(ring.getArgument(0), System.nanoTime());
            return "SENT";
        });
        DeliveryCommandRepository commands = new DeliveryCommandRepository(fleet.db, json);
        commands.createOrFind(command);
        Consumer<DeliveryCommandMessage> look = message -> commands.claim(message.commandId(), 5).ifPresent(claimed -> {
            try {
                dispatcher.run(message, OptionalLong::empty, true);
            } catch (DeliveryProviderTemporarilyUnavailableException waiting) {
                commands.markProviderWait(claimed.id(), waiting.policyDeadline(), "Craves riders are deciding on the order", false);
            }
        });
        look.accept(command);
        assertThat(activeOffers()).containsExactly(nearest);
        assertThat(fleet.db.queryForObject("SELECT next_provider_retry_at > now() + INTERVAL '4 seconds' FROM delivery_schema.delivery_command",
            Boolean.class)).as("left alone, the order looks again only 5 s later").isTrue();

        @SuppressWarnings("unchecked")
        DeliveryServiceBusPublisher publisher = new DeliveryServiceBusPublisher(mock(ObjectProvider.class), mock(ObjectProvider.class), json) {
            @Override
            public void publishNow(DeliveryCommandMessage message, String messageId) {
                look.accept(message);
            }
        };
        FleetPolicyStore policies = new FleetPolicyStore(fleet.db, json);
        FleetTripService trips = new FleetTripService(fleet.db, new FleetTripPay(fleet.db, policies, json, event -> { }),
            new FleetStatusBridge(fleet.db, new DeliveryOutboxRepository(fleet.db, json), commands, mock(DeliveryStatusUpdateService.class), json),
            json, mock(DeliveryCodeClient.class), fleet.transactions, mock(RiderPushClient.class));
        trips.setCommandWake(new DeliveryCommandWake(fleet.db, publisher, json));
        UUID identity = fleet.db.queryForObject("SELECT identity_id FROM fleet_schema.rider WHERE id = ?", UUID.class, nearest);
        UUID offer = fleet.db.queryForObject("SELECT id FROM fleet_schema.trip_offer WHERE rider_id = ?", UUID.class, nearest);

        long declined = System.nanoTime();
        new TransactionTemplate(fleet.transactions).executeWithoutResult(status -> trips.decline(identity, offer));
        for (int i = 0; i < 500 && !rang.containsKey("fcm-+919800000002"); i++) {
            Thread.sleep(10); // the wake runs after the decline commits, on its own thread
        }

        assertThat(rang).as("the next rider's phone was rung").containsKey("fcm-+919800000002");
        long ms = (rang.get("fcm-+919800000002") - declined) / 1_000_000;
        System.out.println("FLEET_NEXT_RIDER_AFTER_DECLINE ms=" + ms);
        assertThat(ms).as("milliseconds from the decline to the next rider's ring").isLessThan(1_000);
    }

    /**
     * Next rider at once, an offer that ran out (CRAVES_FLEET_OFFER_EXPIRY_WAKE_ENABLED): the order looks again as its offer
     * runs out, not up to 5 s later, and that look asks the next rider. Off (the default), the 5 s check as before.
     */
    @Test
    void withTheExpiryWakeOnTheOrderLooksAgainAsItsOfferRunsOutAndTheNextRiderHears() {
        ridersFirst();
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID second = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        secondsPass(17, nearest);
        Instant runsOut = fleet.db.queryForObject("SELECT expires_at FROM fleet_schema.trip_offer WHERE rider_id = ?",
            (row, n) -> row.getTimestamp("expires_at").toInstant(), nearest);

        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true))
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("off: the 5 s check, 2 s after the offer runs out").isAfter(runsOut.plusSeconds(1)));
        dispatcher.setExpiryWake(true);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true))
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("on: as the offer runs out, 3 s from now").isEqualTo(runsOut));
        assertThat(activeOffers()).as("until then it is the first rider's alone").containsExactly(nearest);

        secondsPass(4, nearest);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true))
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("the new offer has its 20 s: the 5 s check").isAfter(Instant.now().plusSeconds(4)));
        assertThat(activeOffers()).as("the look at the offer's end asks the next rider").containsExactly(second);
        assertThat(reason(second)).containsEntry("round", 2).containsEntry("place", 1);
    }

    /** The expiry wake changes no rule: a rider is asked about the same order again only one look (5 s) after their offer ran out. */
    @Test
    void withTheExpiryWakeOnTheSameRiderIsStillAskedAgainOnlyOneLookAfterTheirOfferRanOut() {
        ridersFirst();
        UUID only = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        dispatcher.setExpiryWake(true);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(only);

        secondsPass(21, null);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).as("their 20 s are over: nobody else to ask")
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("no offer is running, so the usual 5 s check").isAfter(Instant.now().plusSeconds(4)));
        assertThat(activeOffers()).isEmpty();
        assertThat(count("fleet_schema.trip_offer")).isOne();

        secondsPass(5, null);
        assertThatThrownBy(() -> dispatcher.run(command, OptionalLong::empty, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("26 s after their first offer, the same rider is asked again").containsExactly(only);
        assertThat(count("fleet_schema.trip_offer")).isEqualTo(2);
    }

    /** R16 16 switched off (the default): an offer whose phone never reported ringing holds the next round up, as before. */
    @Test
    void whileTheUnheardSwitchIsOffAnOfferThatNeverRangHoldsUpTheNextRound() {
        oneAtATime();
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        offeredAgo(nearest, 16);

        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("the usual 5 s check").isAfter(Instant.now().plusSeconds(4)));
        assertThat(activeOffers()).containsExactly(nearest);
        assertThat(count("fleet_schema.trip_offer")).isOne();
    }

    /**
     * R16 16 with CRAVES_FLEET_UNHEARD_NEXT_RIDER_SECONDS at 15: once an offer's phone hasn't reported ringing for 15 s, the
     * next rider hears too while that offer stays open; an offer that rang holds the next round up as before; dispatch looks
     * again as an offer turns unheard, not up to 5 s later; and the rounds still stop at the policy's three.
     */
    @Test
    void withTheUnheardSwitchOnTheNextRiderHearsWhileTheOfferThatNeverRangStaysOpen() {
        oneAtATime();
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID second = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        UUID third = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.010, KITCHEN_LNG, 5, false);
        UUID fourth = FleetDispatchFixtures.riderOnShift(fleet, "+919800000004", KITCHEN_LAT + 0.015, KITCHEN_LNG, 5, false);
        FleetDispatcher unheard = unheardAfter(15);
        assertThatThrownBy(() -> unheard.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(nearest);

        Instant turnsUnheard = offeredAgo(nearest, 12).plusSeconds(15);
        assertThatThrownBy(() -> unheard.run(command, () -> OptionalLong.of(9000), true)).as("12 s: still the first rider's alone")
            .isInstanceOfSatisfying(DeliveryProviderTemporarilyUnavailableException.class,
                waiting -> assertThat(waiting.policyDeadline()).as("looks again as it turns unheard, 3 s from now")
                    .isBeforeOrEqualTo(turnsUnheard).isBefore(Instant.now().plusSeconds(4)));
        assertThat(count("fleet_schema.trip_offer")).isOne();

        offeredAgo(nearest, 16);
        assertThatThrownBy(() -> unheard.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("the next rider hears; the first offer stays open").containsExactlyInAnyOrder(nearest, second);
        assertThat(reason(second)).containsEntry("round", 2).containsEntry("place", 1);

        offeredAgo(second, 16);
        rang(second);
        assertThatThrownBy(() -> unheard.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(count("fleet_schema.trip_offer")).as("a phone that rang holds the next round up").isEqualTo(2);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now() WHERE rider_id = ?", second);
        assertThatThrownBy(() -> unheard.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactlyInAnyOrder(nearest, third);
        assertThat(reason(third)).containsEntry("round", 3);

        offeredAgo(third, 16);
        assertThatThrownBy(() -> unheard.run(command, () -> OptionalLong.of(9000), true)).as("rounds out, offers still open")
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(fleet.db.queryForList("SELECT rider_id FROM fleet_schema.trip_offer", UUID.class)).hasSize(3).doesNotContain(fourth);
        assertThat(activeOffers()).containsExactlyInAnyOrder(nearest, third);
        assertThat(fleet.db.queryForList("SELECT provider || ':' || state FROM fleet_schema.trip_stage", String.class))
            .containsExactly("CRAVES_FLEET:OPEN");
    }

    /** R16 16: the rider whose phone rang late and the next rider both accept at once: exactly one gets the order. */
    @Test
    void whenTheUnheardRiderAndTheNextRiderBothAcceptExactlyOneGetsTheOrder() throws Exception {
        oneAtATime();
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID second = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        FleetDispatcher unheard = unheardAfter(15);
        assertThatThrownBy(() -> unheard.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        offeredAgo(nearest, 16);
        assertThatThrownBy(() -> unheard.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactlyInAnyOrder(nearest, second);

        FleetPolicyStore policies = new FleetPolicyStore(fleet.db, json);
        FleetStatusBridge bridge = new FleetStatusBridge(fleet.db, new DeliveryOutboxRepository(fleet.db, json),
            new DeliveryCommandRepository(fleet.db, json), mock(DeliveryStatusUpdateService.class), json);
        FleetTripService trips = new FleetTripService(fleet.db, new FleetTripPay(fleet.db, policies, json, event -> { }), bridge, json,
            mock(DeliveryCodeClient.class), fleet.transactions, mock(RiderPushClient.class));
        TransactionTemplate transaction = new TransactionTemplate(fleet.transactions);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Object>> taps = new ArrayList<>();
        try (ExecutorService threads = Executors.newFixedThreadPool(2)) {
            for (UUID rider : List.of(nearest, second)) {
                UUID identity = fleet.db.queryForObject("SELECT identity_id FROM fleet_schema.rider WHERE id = ?", UUID.class, rider);
                UUID offer = fleet.db.queryForObject("SELECT id FROM fleet_schema.trip_offer WHERE rider_id = ?", UUID.class, rider);
                taps.add(threads.submit((Callable<Object>) () -> {
                    go.await();
                    try {
                        return transaction.execute(status -> trips.accept(identity, offer, "rider-accept-" + offer));
                    } catch (FleetApiException refused) {
                        return refused;
                    }
                }));
            }
            go.countDown();
        }
        List<Object> outcomes = new ArrayList<>();
        for (Future<Object> tap : taps) {
            outcomes.add(tap.get());
        }

        assertThat(outcomes).filteredOn(FleetTripModels.Trip.class::isInstance).hasSize(1);
        assertThat(outcomes).filteredOn(FleetApiException.class::isInstance).singleElement().satisfies(refused -> {
            assertThat(((FleetApiException) refused).status()).isEqualTo(409);
            assertThat(((FleetApiException) refused).code()).isEqualTo("OFFER_TAKEN");
        });
        assertThat(fleet.db.queryForList("SELECT state FROM fleet_schema.trip_offer ORDER BY state", String.class))
            .containsExactly("ACCEPTED", "LOST");
        assertThat(fleet.db.queryForList("SELECT state || ':' || outcome FROM fleet_schema.trip_stage", String.class))
            .containsExactly("CLOSED:ACCEPTED");
        assertThat(fleet.db.queryForObject("SELECT count(*) FROM delivery_schema.delivery_job", Integer.class)).isOne();
    }

    /** The cost guard can leave riders out: an offer counts only the riders asked together, never the policy's three. */
    @Test
    void anOfferCountsOnlyTheRidersAskedTogether() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID near = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        // 2.2 km x 1.3 to the kitchen: 7052 pay + 500 overhead > 5000 quote + 1000 premium; the near rider's 5850 fits.
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.02, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(5000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(near);
        assertThat(reason(near)).containsEntry("atOnce", 1).containsEntry("riders", 2);
    }

    /** A rider another order reached while the quotes came back isn't counted among the riders asked together. */
    @Test
    void aRiderTakenByAnotherOrderMeanwhileIsNotCounted() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID first = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID taken = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        UUID third = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.010, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, () -> {
            fleet.db.update("INSERT INTO fleet_schema.trip_offer (id, trip_id, rider_id, pay_paise, pay_lines, rate_card_version, "
                + "pickup_distance_m, drop_distance_m, expires_at) VALUES (?, ?, ?, 5000, '[]', '2026-10-v1', 500, 2000, now() + INTERVAL '40 seconds')",
                UUID.randomUUID(), fleet.trip(UUID.randomUUID()), taken);
            return OptionalLong.of(9000);
        }, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        UUID trip = fleet.db.queryForObject("SELECT id FROM fleet_schema.trip WHERE chef_sub_order_id = ?", UUID.class, chefSubOrderId);
        assertThat(fleet.db.queryForList("SELECT rider_id FROM fleet_schema.trip_offer WHERE trip_id = ?", UUID.class, trip))
            .containsExactlyInAnyOrder(first, third);
        assertThat(reason(first)).containsEntry("atOnce", 2).containsEntry("place", 1);
        assertThat(reason(third)).containsEntry("atOnce", 2).containsEntry("place", 3);
    }

    /** A rider who starts a break while the plan fetches quotes gets no offer; the others do. */
    @Test
    void aRiderWhoStartsABreakWhileTheQuotesComeBackGetsNoOffer() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID resting = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID working = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        assertThatThrownBy(() -> dispatcher.run(command, () -> {
            FleetDispatchFixtures.onBreak(fleet.db, resting, 0, 10);
            return OptionalLong.of(9000);
        }, true)).isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(working);
    }

    /** Phase 4: a rider on a break hears of no order until it ends; the riders working hear as usual. */
    @Test
    void aRiderOnABreakHearsOfNoOrderUntilItEnds() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID resting = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        UUID working = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        FleetDispatchFixtures.onBreak(fleet.db, resting, 0, 10);
        assertThat(dispatcher.ridersNear(KITCHEN_LAT, KITCHEN_LNG)).isOne();
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(working);

        fleet.db.update("UPDATE fleet_schema.rider_break SET started_at = now() - INTERVAL '10 minutes', ends_at = now() - INTERVAL '1 second' "
            + "WHERE rider_id = ?", resting);
        assertThat(dispatcher.ridersNear(KITCHEN_LAT, KITCHEN_LNG)).as("the break is over").isEqualTo(1);
    }

    /**
     * Phase 4 rider choices: with CRAVES_FLEET_RIDER_CHOICES_ENABLED, a rider who chose a nearer pickup (as the offer shows it,
     * straight line x 1.3) or a shorter drop than the order's hears nothing of it; with the switch off their choices are ignored.
     */
    @Test
    void withRiderChoicesOnEachRidersFarthestPickupAndDropCount() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID shortDrops = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.003, KITCHEN_LNG, 5, false);
        UUID nearKitchens = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        UUID anything = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.010, KITCHEN_LNG, 5, false);
        fleet.db.update("UPDATE fleet_schema.rider SET max_drop_m = 3000 WHERE id = ?", shortDrops);       // the drop is 3.5 km
        fleet.db.update("UPDATE fleet_schema.rider SET max_pickup_m = 500 WHERE id = ?", nearKitchens);    // 556 m x 1.3 = 723 m
        FleetDispatcher choices = new FleetDispatcher(fleet.db, fleet.transactions, new FleetPolicyStore(fleet.db, json),
            new FleetTestMode(fleet.db, FleetDatabase.properties(true)), roads, push, json, false, true);
        assertThatThrownBy(() -> choices.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactly(anything);
        assertThat(choices.ridersNear(KITCHEN_LAT, KITCHEN_LNG)).as("the rider deciding is busy; without an order, distances rule "
            + "nobody out").isEqualTo(2);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now()");
        UUID other = UUID.fromString("0bde0202-2222-4222-8222-222222222222");
        FleetDispatchFixtures.kitchen(fleet.db, other, true);
        assertThatThrownBy(() -> dispatcher.run(FleetDispatchFixtures.command(other), () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("switched off: every nearby rider hears").containsExactlyInAnyOrder(shortDrops, nearKitchens, anything);
    }

    /**
     * Phase 5 heading home, with rider choices on: a rider heading home hears only of an order whose drop leaves them nearer
     * home, and the offer says how much nearer; one whose home lies the other way hears nothing of it; a rider with a home
     * spot who isn't heading home, or whose hour ran out, hears as usual. With the switch off, heading home is ignored.
     */
    @Test
    void aRiderHeadingHomeHearsOnlyOfOrdersThatTakeThemHome() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID homeward = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.003, KITCHEN_LNG, 5, false);
        UUID otherWay = FleetDispatchFixtures.riderOnShift(fleet, "+919800000002", KITCHEN_LAT + 0.004, KITCHEN_LNG, 5, false);
        UUID notHeading = FleetDispatchFixtures.riderOnShift(fleet, "+919800000003", KITCHEN_LAT + 0.005, KITCHEN_LNG, 5, false);
        home(homeward, "17.47", "78.35", "now() + INTERVAL '50 minutes'");   // north-west, past the Kondapur drop
        home(otherWay, "17.43", "78.42", "now() + INTERVAL '50 minutes'");   // south-east: the drop is the other way
        home(notHeading, "17.43", "78.42", null);
        FleetDispatcher choices = new FleetDispatcher(fleet.db, fleet.transactions, new FleetPolicyStore(fleet.db, json),
            new FleetTestMode(fleet.db, FleetDatabase.properties(true)), roads, push, json, false, true);
        assertThatThrownBy(() -> choices.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).containsExactlyInAnyOrder(homeward, notHeading);
        assertThat(((Number) reason(homeward).get("homeNearerM")).intValue()).as("from about 4.9 km to about 1.5 km from home")
            .isBetween(3_200, 3_500);
        assertThat(reason(notHeading)).doesNotContainKey("homeNearerM");

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now()");
        fleet.db.update("UPDATE fleet_schema.rider_shift SET heading_home_until = now() - INTERVAL '1 second' WHERE rider_id = ?", otherWay);
        UUID second = UUID.fromString("0bde0202-2222-4222-8222-222222222222");
        FleetDispatchFixtures.kitchen(fleet.db, second, true);
        assertThatThrownBy(() -> choices.run(FleetDispatchFixtures.command(second), () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("the hour ran out: the rider hears as usual").contains(otherWay);

        fleet.db.update("UPDATE fleet_schema.trip_offer SET state = 'DECLINED', decided_at = now()");
        UUID third = UUID.fromString("0bde0303-3333-4333-8333-333333333333");
        FleetDispatchFixtures.kitchen(fleet.db, third, true);
        home(otherWay, "17.43", "78.42", "now() + INTERVAL '50 minutes'");
        assertThatThrownBy(() -> dispatcher.run(FleetDispatchFixtures.command(third), () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).as("switched off: heading home is ignored").containsExactlyInAnyOrder(homeward, otherWay, notHeading);
    }

    /** The rider's home spot (2 decimal places, as the app sends it) and, when headingUntil isn't null, heading home until then. */
    private void home(UUID rider, String lat, String lng, String headingUntil) {
        fleet.db.update("UPDATE fleet_schema.rider SET home_lat = CAST(? AS numeric), home_lng = CAST(? AS numeric), home_saved_at = now() "
            + "WHERE id = ?", lat, lng, rider);
        fleet.db.update("UPDATE fleet_schema.rider_shift SET heading_home_until = " + (headingUntil == null ? "NULL" : headingUntil)
            + " WHERE rider_id = ? AND ended_at IS NULL", rider);
    }

    /** A live policy that offers to one rider at a time, 20 s each, up to three rounds in a 90 s stage, with this fair band. */
    private void fairPolicy(int bandM) {
        FleetDispatchFixtures.policy(fleet.db, "live", 20, 90, 1, 3, bandM);
    }

    /** A live policy that offers to one rider at a time, nearest first, 40 s each, up to three rounds in a 120 s stage. */
    private void oneAtATime() {
        FleetDispatchFixtures.policy(fleet.db, "live", 40, 120, 1, 3, 0);
    }

    /** The owner's rule of 11 Nov 2026, live: one rider at a time, nearest first, 20 s each, no limit on rounds in a 300 s stage. */
    private void ridersFirst() {
        FleetDispatchFixtures.policy(fleet.db, "live", 20, 300, 1, 0, 0);
    }

    /**
     * Seconds pass for the rider's offers (null: for every offer). After 21 an open one has run out; after 26 its rider may
     * be asked about the same order again.
     */
    private void secondsPass(int seconds, UUID rider) {
        fleet.db.update("UPDATE fleet_schema.trip_offer SET offered_at = offered_at - make_interval(secs => ?), expires_at = expires_at - "
            + "make_interval(secs => ?), decided_at = decided_at - make_interval(secs => ?) WHERE CAST(? AS uuid) IS NULL "
            + "OR rider_id = CAST(? AS uuid)", seconds, seconds, seconds, rider, rider);
    }

    /** The orders with an offer a rider is deciding on now. */
    private List<UUID> ordersOffered() {
        return fleet.db.queryForList("SELECT t.chef_sub_order_id FROM fleet_schema.trip_offer o JOIN fleet_schema.trip t ON t.id = o.trip_id "
            + "WHERE o.state = 'ACTIVE' AND o.expires_at > now()", UUID.class);
    }

    /** The states of the order's offers, oldest first. */
    private List<String> offerStates(UUID order) {
        return fleet.db.queryForList("SELECT o.state FROM fleet_schema.trip_offer o JOIN fleet_schema.trip t ON t.id = o.trip_id "
            + "WHERE t.chef_sub_order_id = ? ORDER BY o.round", String.class, order);
    }

    /** The order's stages in order, as provider:state:outcome. */
    private List<String> stages() {
        return fleet.db.queryForList("SELECT provider || ':' || state || ':' || COALESCE(outcome, '') FROM fleet_schema.trip_stage ORDER BY seq",
            String.class);
    }

    /** A dispatcher with CRAVES_FLEET_UNHEARD_NEXT_RIDER_SECONDS at seconds (R16 16). */
    private FleetDispatcher unheardAfter(int seconds) {
        return new FleetDispatcher(fleet.db, fleet.transactions, new FleetPolicyStore(fleet.db, json),
            new FleetTestMode(fleet.db, FleetDatabase.properties(true)), roads, push, json, false, false, seconds);
    }

    /** The rider's open offer went out secondsAgo, with the rest of its 40 s still to run. Returns when it went out. */
    private Instant offeredAgo(UUID rider, int secondsAgo) {
        return fleet.db.queryForObject("UPDATE fleet_schema.trip_offer SET offered_at = now() - make_interval(secs => ?), "
            + "expires_at = now() + make_interval(secs => ?) WHERE rider_id = ? AND state = 'ACTIVE' RETURNING offered_at",
            (row, n) -> row.getTimestamp("offered_at").toInstant(), secondsAgo, 40 - secondsAgo, rider);
    }

    /** The rider's phone reported their open offer ringing a second after it went out (an offer receipt on /locations). */
    private void rang(UUID rider) {
        fleet.db.update("UPDATE fleet_schema.trip_offer SET rang_at = offered_at + INTERVAL '1 second', rang_channel = 'fcm' "
            + "WHERE rider_id = ? AND state = 'ACTIVE'", rider);
    }

    /** A rider's day so far: online since minutesOnline ago (their shift started then) and paise credited today. */
    private void day(UUID rider, long paise, int minutesOnline) {
        fleet.db.update("UPDATE fleet_schema.rider_shift SET started_at = now() - make_interval(mins => ?) WHERE rider_id = ? "
            + "AND ended_at IS NULL", minutesOnline, rider);
        if (paise > 0) {
            UUID trip = fleet.trip(UUID.randomUUID());
            fleet.db.update("UPDATE fleet_schema.trip SET rider_id = ?, state = 'DELIVERED', finished_at = now() - INTERVAL '30 minutes', "
                + "pay_finalized_at = now() - INTERVAL '30 minutes' WHERE id = ?", rider, trip);
            fleet.db.update("INSERT INTO fleet_schema.rider_earning (id, rider_id, trip_id, component, revision, business_key, gross_paise, "
                + "withheld_paise, net_paise, rate_card_version, withdrawable_at) VALUES (?, ?, ?, 'base', 1, ?, ?, 0, ?, '2026-10-v1', now())",
                UUID.randomUUID(), rider, trip, "fleet-trip-pay/" + trip + "/base/1", paise, paise);
        }
    }

    private List<UUID> activeOffers() {
        return fleet.db.queryForList("SELECT rider_id FROM fleet_schema.trip_offer WHERE state = 'ACTIVE' AND expires_at > now()", UUID.class);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> reason(UUID rider) {
        try {
            return json.readValue(fleet.db.queryForObject("SELECT reason::text FROM fleet_schema.trip_offer WHERE rider_id = ? "
                + "ORDER BY offered_at DESC LIMIT 1", String.class, rider), Map.class);
        } catch (com.fasterxml.jackson.core.JsonProcessingException exception) {
            throw new IllegalStateException(exception);
        }
    }

    /** Rain mode (R16 19) set to level, with a dispatcher and policy store that read it. */
    private FleetDispatcher inRain(String level) {
        FleetRain rain = new FleetRain(fleet.db, new FleetEta(fleet.db, "off", ""), false);
        rain.set(level, UUID.randomUUID(), "Admin +91 98xxxxx210");
        FleetPolicyStore policies = new FleetPolicyStore(fleet.db, json);
        policies.setRain(rain);
        FleetDispatcher rainy = new FleetDispatcher(fleet.db, fleet.transactions, policies,
            new FleetTestMode(fleet.db, FleetDatabase.properties(true)), roads, push, json);
        rainy.setRain(rain);
        return rainy;
    }

    @Test
    void inRainOffersAddTheRateCardsTopUpGive45SecondsAndTheSearchStartsEarlier() throws Exception {
        // The top-up goes on the card before it is published (published cards never change).
        fleet.db.update("UPDATE fleet_schema.rate_card SET rain_top_up_paise = 2000 WHERE version = '2026-10-v1'");
        FleetDispatchFixtures.policy(fleet.db, "live");
        UUID nearest = FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        FleetDispatcher rainy = inRain("on");
        assertThat(rainy.dispatchEarlier()).isEqualTo(java.time.Duration.ofMinutes(5));
        assertThat(dispatcher.dispatchEarlier()).as("without rain mode").isZero();

        assertThatThrownBy(() -> rainy.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        Map<String, Object> offer = fleet.db.queryForMap("SELECT pay_paise, pay_lines::text AS lines, "
            + "round(EXTRACT(EPOCH FROM expires_at - offered_at)) AS seconds FROM fleet_schema.trip_offer WHERE rider_id = ?", nearest);
        assertThat(offer.get("seconds")).as("the policy's 40 s, at least 45 in rain").isEqualTo(new java.math.BigDecimal("45"));
        // 4000 base + 1350 drop km (the pickup is inside the free km) + the card's 2000 rain top-up, all locked.
        assertThat(offer.get("pay_paise")).isEqualTo(7350L);
        JsonNode lines = json.readTree((String) offer.get("lines"));
        assertThat(lines.findValuesAsText("component")).containsExactly("base", "drop-km", "rain");
        assertThat(lines.get(2).get("label").asText()).isEqualTo("rain top-up");
    }

    @Test
    void severeRainSendsNewOrdersStraightToBorzoOrPidgeAndKeepsTheOffersRidersHave() {
        FleetDispatchFixtures.policy(fleet.db, "live");
        FleetDispatchFixtures.riderOnShift(fleet, "+919800000001", KITCHEN_LAT + 0.001, KITCHEN_LNG, 5, false);
        FleetDispatcher severe = inRain("severe");
        assertThat(severe.run(command, () -> OptionalLong.of(9000), true)).as("a free rider, but severe weather").isEmpty();
        assertThat(count("fleet_schema.trip")).isZero();
        verifyNoInteractions(push);

        // An order riders were already offered before it turned severe (this dispatcher reads no rain mode) carries on as it was.
        assertThatThrownBy(() -> dispatcher.run(command, () -> OptionalLong.of(9000), true))
            .isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThatThrownBy(() -> inRain("severe").run(command, () -> OptionalLong.of(9000), true))
            .as("riders are still deciding").isInstanceOf(DeliveryProviderTemporarilyUnavailableException.class);
        assertThat(activeOffers()).hasSize(1);
    }

    private int count(String table) {
        return fleet.db.queryForObject("SELECT count(*) FROM " + table, Integer.class);
    }
}
