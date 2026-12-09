package in.craves.advanced.promotions;

import in.craves.advanced.platform.data.Cursor;
import in.craves.advanced.platform.data.Sql;
import in.craves.advanced.promotions.PromotionsDtos.DiscountKind;
import in.craves.advanced.promotions.PromotionsDtos.FundedBy;
import in.craves.advanced.promotions.PromotionsDtos.Audience;
import in.craves.advanced.promotions.PromotionsDtos.NewPromotion;
import in.craves.advanced.promotions.PromotionsDtos.PromotionEligibility;
import in.craves.advanced.promotions.PromotionsDtos.PromotionPerson;
import in.craves.advanced.promotions.PromotionsDtos.PromotionUniqueCode;
import in.craves.advanced.promotions.PromotionsDtos.PromotionRedemption;
import in.craves.advanced.promotions.PromotionsDtos.PromotionStatus;
import in.craves.advanced.promotions.PromotionsDtos.RedemptionStatus;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Set;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

@Repository
class PromotionsRepository {
    record Promotion(UUID id, NewPromotion terms, PromotionStatus status, Instant activatedAt, long version, Instant updatedAt) { }

    /** Reservations that still count (not expired) and confirmations: how many, and how much discount. */
    record Committed(int reserved, int confirmed, long paise) {
        static final Committed NONE = new Committed(0, 0, 0);

        int count() {
            return reserved + confirmed;
        }
    }

    private static final String PROMOTION = "id, name, title, description, code, discount_kind, percent_off, flat_paise, max_discount_paise, "
            + "min_order_paise, kitchen_ids, funded_by, per_person_limit, total_budget_paise, max_redemptions, starts_at, ends_at, listed, status, "
            + "activated_at, version, updated_at, audience, pincode_prefixes, single_use_codes, days_of_week, window_from, window_until, per_person_daily_limit, menu_item_ids, buy_quantity, free_quantity, payment_methods, upi_apps, card_networks, card_bin_prefixes";
    private static final String REDEMPTION = "id, promotion_id, person_id, discount_paise, subtotal_paise, eligible_subtotal_paise, status, "
            + "order_id, expires_at, created_at, unique_code";
    private static final String COUNTS = "status = 'CONFIRMED' OR (status = 'RESERVED' AND expires_at > ?)";
    private final JdbcTemplate jdbc;

    PromotionsRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    void insertPromotion(UUID id, NewPromotion p, UUID actor, Instant now) {
        jdbc.update("INSERT INTO adv_promotions.promotion (id, name, title, description, code, discount_kind, percent_off, flat_paise, "
                        + "max_discount_paise, min_order_paise, kitchen_ids, funded_by, per_person_limit, total_budget_paise, max_redemptions, starts_at, "
                        + "ends_at, listed, status, version, created_by, updated_by, created_at, updated_at, audience, pincode_prefixes, single_use_codes, "
                        + "days_of_week, window_from, window_until, per_person_daily_limit, menu_item_ids, buy_quantity, free_quantity, payment_methods, upi_apps, "
                        + "card_networks, card_bin_prefixes) "
                        + "VALUES (?,?,?,?,?,?,?,?,?,?,CAST(? AS uuid[]),?,?,?,?,?,?,?,'DRAFT',1,?,?,?,?,?,CAST(? AS text[]),?,CAST(? AS smallint[]),CAST(? AS time),CAST(? AS time),?,"
                        + "CAST(? AS uuid[]),?,?,CAST(? AS text[]),CAST(? AS text[]),CAST(? AS text[]),CAST(? AS text[]))",
                id, p.name(), p.title(), p.description(), p.code(), p.discountKind().name(), p.percentOff(), p.flatPaise(), p.maxDiscountPaise(),
                p.minOrderPaise(), uuids(p.kitchenIds()), p.fundedBy().name(), p.perPersonLimit(), p.totalBudgetPaise(), p.maxRedemptions(),
                Sql.ts(p.startsAt()), Sql.ts(p.endsAt()), p.listed(), actor, actor, Sql.ts(now), Sql.ts(now), p.eligibility().audience().name(),
                p.eligibility().pincodePrefixes().toArray(String[]::new), p.eligibility().singleUseCodes(), days(p), p.eligibility().fromTimeIst(),
                p.eligibility().untilTimeIst(), p.eligibility().perPersonDailyLimit(), uuids(p.dishes().menuItemIds()), p.dishes().buyQuantity(),
                p.dishes().freeQuantity(), payment(p)[0], payment(p)[1], payment(p)[2], payment(p)[3]);
    }

    void updatePromotion(UUID id, NewPromotion p, PromotionStatus status, Instant activatedAt, UUID actor, Instant now) {
        jdbc.update("UPDATE adv_promotions.promotion SET name = ?, title = ?, description = ?, code = ?, discount_kind = ?, percent_off = ?, "
                        + "flat_paise = ?, max_discount_paise = ?, min_order_paise = ?, kitchen_ids = CAST(? AS uuid[]), funded_by = ?, per_person_limit = ?, "
                        + "total_budget_paise = ?, max_redemptions = ?, starts_at = ?, ends_at = ?, listed = ?, status = ?, activated_at = ?, "
                        + "version = version + 1, updated_by = ?, updated_at = ?, audience = ?, pincode_prefixes = CAST(? AS text[]), single_use_codes = ?, "
                        + "days_of_week = CAST(? AS smallint[]), window_from = CAST(? AS time), window_until = CAST(? AS time), per_person_daily_limit = ?, "
                        + "menu_item_ids = CAST(? AS uuid[]), buy_quantity = ?, free_quantity = ?, payment_methods = CAST(? AS text[]), upi_apps = CAST(? AS text[]), "
                        + "card_networks = CAST(? AS text[]), card_bin_prefixes = CAST(? AS text[]) WHERE id = ?",
                p.name(), p.title(), p.description(), p.code(), p.discountKind().name(), p.percentOff(), p.flatPaise(), p.maxDiscountPaise(),
                p.minOrderPaise(), uuids(p.kitchenIds()), p.fundedBy().name(), p.perPersonLimit(), p.totalBudgetPaise(), p.maxRedemptions(),
                Sql.ts(p.startsAt()), Sql.ts(p.endsAt()), p.listed(), status.name(), Sql.ts(activatedAt), actor, Sql.ts(now),
                p.eligibility().audience().name(), p.eligibility().pincodePrefixes().toArray(String[]::new), p.eligibility().singleUseCodes(), days(p),
                p.eligibility().fromTimeIst(), p.eligibility().untilTimeIst(), p.eligibility().perPersonDailyLimit(),
                uuids(p.dishes().menuItemIds()), p.dishes().buyQuantity(), p.dishes().freeQuantity(), payment(p)[0], payment(p)[1], payment(p)[2],
                payment(p)[3], id);
    }

    Optional<Promotion> promotion(UUID id, boolean forUpdate) {
        return jdbc.query("SELECT " + PROMOTION + " FROM adv_promotions.promotion WHERE id = ?" + (forUpdate ? " FOR UPDATE" : ""),
                PromotionsRepository::promotion, id).stream().findFirst();
    }

    Optional<Promotion> promotionByCode(String code) {
        return jdbc.query("SELECT " + PROMOTION + " FROM adv_promotions.promotion WHERE code = ?", PromotionsRepository::promotion, code)
                .stream().findFirst();
    }

    List<Promotion> promotions() {
        return jdbc.query("SELECT " + PROMOTION + " FROM adv_promotions.promotion ORDER BY created_at DESC, id", PromotionsRepository::promotion);
    }

    /** ACTIVE and inside their window, ending soonest first. */
    List<Promotion> live(Instant now) {
        return jdbc.query("SELECT " + PROMOTION + " FROM adv_promotions.promotion WHERE status = 'ACTIVE' AND starts_at <= ? AND ends_at > ? "
                + "ORDER BY ends_at, id", PromotionsRepository::promotion, Sql.ts(now), Sql.ts(now));
    }

    /**
     * reservedAfter: reservations count while they expire after this instant. Reads only rows that still count, through the two
     * partial indexes, so the cost follows live reservations and confirmations (bounded by the budget), never released history.
     */
    Map<UUID, Committed> committed(List<UUID> promotionIds, Instant reservedAfter) {
        Map<UUID, Committed> committed = new HashMap<>();
        if (promotionIds.isEmpty()) return committed;
        jdbc.query("SELECT promotion_id, sum(reserved) AS reserved, sum(confirmed) AS confirmed, sum(paise) AS paise FROM ("
                        + "SELECT promotion_id, count(*) AS reserved, 0 AS confirmed, sum(discount_paise) AS paise FROM adv_promotions.redemption "
                        + "WHERE status = 'RESERVED' AND promotion_id = ANY(CAST(? AS uuid[])) AND expires_at > ? GROUP BY promotion_id "
                        + "UNION ALL SELECT promotion_id, 0, count(*), sum(discount_paise) FROM adv_promotions.redemption "
                        + "WHERE status = 'CONFIRMED' AND promotion_id = ANY(CAST(? AS uuid[])) GROUP BY promotion_id) counted GROUP BY promotion_id",
                rs -> {
                    committed.put(rs.getObject("promotion_id", UUID.class), new Committed(rs.getInt("reserved"), rs.getInt("confirmed"), rs.getLong("paise")));
                }, uuids(promotionIds), Sql.ts(reservedAfter), uuids(promotionIds));
        return committed;
    }

    /** How many times the person has reserved (still counting) or used each promotion. */
    Map<UUID, Integer> personCounts(UUID person, List<UUID> promotionIds, Instant reservedAfter) {
        Map<UUID, Integer> counts = new HashMap<>();
        if (promotionIds.isEmpty()) return counts;
        jdbc.query("SELECT promotion_id, count(*) AS used FROM adv_promotions.redemption WHERE person_id = ? AND promotion_id = ANY(CAST(? AS uuid[])) "
                        + "AND (" + COUNTS + ") GROUP BY promotion_id",
                rs -> {
                    counts.put(rs.getObject("promotion_id", UUID.class), rs.getInt("used"));
                }, person, uuids(promotionIds), Sql.ts(reservedAfter));
        return counts;
    }

    Optional<PromotionRedemption> liveReservation(UUID promotionId, UUID person, Instant now) {
        return jdbc.query("SELECT " + REDEMPTION + " FROM adv_promotions.redemption WHERE promotion_id = ? AND person_id = ? AND status = 'RESERVED' "
                + "AND expires_at > ?", PromotionsRepository::redemption, promotionId, person, Sql.ts(now)).stream().findFirst();
    }

    void insertRedemption(PromotionRedemption r, String deliveryPincode, PromotionsDtos.PromotionPaymentChoice payment, Instant now) {
        jdbc.update("INSERT INTO adv_promotions.redemption (id, promotion_id, person_id, discount_paise, subtotal_paise, eligible_subtotal_paise, "
                        + "status, order_id, expires_at, created_at, updated_at, unique_code, delivery_pincode, payment_method, payment_upi_app, payment_card_network, "
                        + "payment_card_bin) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                r.id(), r.promotionId(), r.personId(), r.discountPaise(), r.subtotalPaise(), r.eligibleSubtotalPaise(), r.status().name(), r.orderId(),
                Sql.ts(r.expiresAt()), Sql.ts(r.createdAt()), Sql.ts(now), r.uniqueCode(), deliveryPincode,
                payment == null ? null : payment.method().name(), upi(payment) && payment.upiApp() != null ? payment.upiApp().toUpperCase(java.util.Locale.ROOT) : null,
                card(payment) && payment.cardNetwork() != null ? payment.cardNetwork().name() : null, card(payment) ? payment.cardBin() : null);
    }

    /** Only the details of the method used are kept (no card digits for a UPI payment). */
    private static boolean upi(PromotionsDtos.PromotionPaymentChoice payment) {
        return payment != null && payment.method() == PromotionsDtos.PaymentMethod.UPI;
    }

    private static boolean card(PromotionsDtos.PromotionPaymentChoice payment) {
        return payment != null && payment.method() == PromotionsDtos.PaymentMethod.CARD;
    }

    Optional<PromotionRedemption> redemption(UUID id, boolean forUpdate) {
        return jdbc.query("SELECT " + REDEMPTION + " FROM adv_promotions.redemption WHERE id = ?" + (forUpdate ? " FOR UPDATE" : ""),
                PromotionsRepository::redemption, id).stream().findFirst();
    }

    void setRedemption(UUID id, RedemptionStatus status, UUID orderId, Instant now) {
        jdbc.update("UPDATE adv_promotions.redemption SET status = ?, order_id = ?, updated_at = ? WHERE id = ?", status.name(), orderId, Sql.ts(now), id);
    }

    /** Newest first, after the cursor. */
    List<PromotionRedemption> redemptionsOfPromotion(UUID promotionId, Cursor after, int limit) {
        if (after == null) {
            return jdbc.query("SELECT " + REDEMPTION + " FROM adv_promotions.redemption WHERE promotion_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
                    PromotionsRepository::redemption, promotionId, limit);
        }
        return jdbc.query("SELECT " + REDEMPTION + " FROM adv_promotions.redemption WHERE promotion_id = ? AND (created_at, id) < (?, ?) "
                + "ORDER BY created_at DESC, id DESC LIMIT ?", PromotionsRepository::redemption, promotionId, Sql.ts(after.at()), after.id(), limit);
    }

    /** M28a/M28e personal details kept on the person's redemptions, for export. */
    List<Map<String, Object>> redemptionDetailsOfPerson(UUID person) {
        return jdbc.queryForList("SELECT id, delivery_pincode, payment_method, payment_upi_app, payment_card_network, payment_card_bin "
                + "FROM adv_promotions.redemption WHERE person_id = ? AND (delivery_pincode IS NOT NULL OR payment_method IS NOT NULL) "
                + "ORDER BY created_at DESC, id", person);
    }

    List<PromotionRedemption> redemptionsOfPerson(UUID person) {
        return jdbc.query("SELECT " + REDEMPTION + " FROM adv_promotions.redemption WHERE person_id = ? ORDER BY created_at DESC, id",
                PromotionsRepository::redemption, person);
    }

    /** Deletes what no longer counts and the person's places on promotion lists; the rest is unlinked, so budgets and caps stay right. */
    int erase(UUID person, UUID erased, Instant reservedAfter, Instant now) {
        return jdbc.update("DELETE FROM adv_promotions.redemption WHERE person_id = ? AND NOT (" + COUNTS + ")", person, Sql.ts(reservedAfter))
                + jdbc.update("UPDATE adv_promotions.redemption SET person_id = ?, delivery_pincode = NULL, payment_upi_app = NULL, payment_card_bin = NULL, updated_at = ? WHERE person_id = ?",
                        erased, Sql.ts(now), person)
                + jdbc.update("DELETE FROM adv_promotions.promotion_person WHERE person_id = ?", person);
    }

    /** M28a: the delivery pincode the customer gave at reserve, or null. */
    String redemptionPincode(UUID redemptionId) {
        return jdbc.queryForList("SELECT delivery_pincode FROM adv_promotions.redemption WHERE id = ?", String.class, redemptionId).stream()
                .filter(java.util.Objects::nonNull).findFirst().orElse(null);
    }

    /** M28e: the payment the customer gave at reserve, or null. */
    PromotionsDtos.PromotionPaymentChoice redemptionPayment(UUID redemptionId) {
        return jdbc.query("SELECT payment_method, payment_upi_app, payment_card_network, payment_card_bin FROM adv_promotions.redemption WHERE id = ?",
                (rs, i) -> rs.getString("payment_method") == null ? null : new PromotionsDtos.PromotionPaymentChoice(
                        PromotionsDtos.PaymentMethod.valueOf(rs.getString("payment_method")), rs.getString("payment_upi_app"),
                        rs.getString("payment_card_network") == null ? null : PromotionsDtos.CardNetwork.valueOf(rs.getString("payment_card_network")),
                        rs.getString("payment_card_bin")), redemptionId).stream().filter(java.util.Objects::nonNull).findFirst().orElse(null);
    }

    /** M28a: the promotions (of these) whose list names the person. */
    Set<UUID> listedFor(UUID person, List<UUID> promotionIds) {
        Set<UUID> listed = new HashSet<>();
        if (promotionIds.isEmpty()) return listed;
        jdbc.query("SELECT promotion_id FROM adv_promotions.promotion_person WHERE person_id = ? AND promotion_id = ANY(CAST(? AS uuid[]))",
                rs -> {
                    listed.add(rs.getObject("promotion_id", UUID.class));
                }, person, uuids(promotionIds));
        return listed;
    }

    int addPeople(UUID promotionId, List<UUID> people, UUID actor, Instant now) {
        int added = 0;
        for (UUID person : people) {
            added += jdbc.update("INSERT INTO adv_promotions.promotion_person (promotion_id, person_id, added_by, added_at) VALUES (?,?,?,?) "
                    + "ON CONFLICT DO NOTHING", promotionId, person, actor, Sql.ts(now));
        }
        return added;
    }

    int removePeople(UUID promotionId, List<UUID> people) {
        if (people.isEmpty()) return 0;
        return jdbc.update("DELETE FROM adv_promotions.promotion_person WHERE promotion_id = ? AND person_id = ANY(CAST(? AS uuid[]))",
                promotionId, uuids(people));
    }

    /** Newest first, after the cursor. */
    List<PromotionPerson> people(UUID promotionId, Cursor after, int limit) {
        RowMapper<PromotionPerson> mapper = (rs, i) -> new PromotionPerson(rs.getObject("person_id", UUID.class), Sql.instant(rs, "added_at"));
        if (after == null) {
            return jdbc.query("SELECT person_id, added_at FROM adv_promotions.promotion_person WHERE promotion_id = ? "
                    + "ORDER BY added_at DESC, person_id DESC LIMIT ?", mapper, promotionId, limit);
        }
        return jdbc.query("SELECT person_id, added_at FROM adv_promotions.promotion_person WHERE promotion_id = ? AND (added_at, person_id) < (?, ?) "
                + "ORDER BY added_at DESC, person_id DESC LIMIT ?", mapper, promotionId, Sql.ts(after.at()), after.id(), limit);
    }

    List<UUID> promotionsListing(UUID person) {
        return jdbc.queryForList("SELECT promotion_id FROM adv_promotions.promotion_person WHERE person_id = ? ORDER BY promotion_id", UUID.class, person);
    }

    /** false when the code is taken (by another unique code). */
    boolean insertUniqueCode(UUID promotionId, String code, UUID actor, Instant now) {
        return jdbc.update("INSERT INTO adv_promotions.unique_code (id, code, promotion_id, created_by, created_at) VALUES (?,?,?,?,?) "
                + "ON CONFLICT (code) DO NOTHING", UUID.randomUUID(), code, promotionId, actor, Sql.ts(now)) == 1;
    }

    Optional<UUID> promotionOfUniqueCode(String code) {
        return jdbc.queryForList("SELECT promotion_id FROM adv_promotions.unique_code WHERE code = ?", UUID.class, code).stream().findFirst();
    }

    boolean uniqueCodeExists(String code) {
        return !jdbc.queryForList("SELECT 1 FROM adv_promotions.unique_code WHERE code = ?", Integer.class, code).isEmpty();
    }

    int uniqueCodeCount(UUID promotionId) {
        return jdbc.queryForObject("SELECT count(*) FROM adv_promotions.unique_code WHERE promotion_id = ?", Integer.class, promotionId);
    }

    /** Whether another redemption than this one is confirmed with the code, or holds it in a reservation that still counts. */
    boolean uniqueCodeTaken(String code, UUID except, Instant reservedAfter) {
        return !jdbc.queryForList("SELECT 1 FROM adv_promotions.redemption WHERE unique_code = ? AND id <> ? AND (" + COUNTS + ") LIMIT 1",
                Integer.class, code, except, Sql.ts(reservedAfter)).isEmpty();
    }

    /** Newest first, after the cursor, with whether each is used or held. */
    List<PromotionUniqueCode> uniqueCodes(UUID promotionId, Cursor after, int limit, Instant reservedAfter) {
        String select = "SELECT c.id, c.code, c.created_at, "
                + "EXISTS (SELECT 1 FROM adv_promotions.redemption r WHERE r.unique_code = c.code AND r.status = 'CONFIRMED') AS used, "
                + "EXISTS (SELECT 1 FROM adv_promotions.redemption r WHERE r.unique_code = c.code AND r.status = 'RESERVED' AND r.expires_at > ?) AS reserved "
                + "FROM adv_promotions.unique_code c WHERE c.promotion_id = ? ";
        RowMapper<PromotionUniqueCode> mapper = (rs, i) -> new PromotionUniqueCode(rs.getObject("id", UUID.class),
                rs.getString("code"), Sql.instant(rs, "created_at"), rs.getBoolean("used"), rs.getBoolean("reserved"));
        if (after == null) {
            return jdbc.query(select + "ORDER BY c.created_at DESC, c.id DESC LIMIT ?", mapper, Sql.ts(reservedAfter), promotionId, limit);
        }
        return jdbc.query(select + "AND (c.created_at, c.id) < (?, ?) ORDER BY c.created_at DESC, c.id DESC LIMIT ?", mapper, Sql.ts(reservedAfter),
                promotionId, Sql.ts(after.at()), after.id(), limit);
    }

    private static Promotion promotion(ResultSet rs, int i) throws SQLException {
        NewPromotion terms = new NewPromotion(rs.getString("name"), rs.getString("title"), rs.getString("description"), rs.getString("code"),
                DiscountKind.valueOf(rs.getString("discount_kind")), rs.getObject("percent_off", Integer.class), rs.getObject("flat_paise", Long.class),
                rs.getObject("max_discount_paise", Long.class), rs.getLong("min_order_paise"), List.of((UUID[]) rs.getArray("kitchen_ids").getArray()),
                FundedBy.valueOf(rs.getString("funded_by")), rs.getInt("per_person_limit"), rs.getLong("total_budget_paise"),
                rs.getObject("max_redemptions", Integer.class), Sql.instant(rs, "starts_at"), Sql.instant(rs, "ends_at"), rs.getBoolean("listed"),
                new PromotionEligibility(Audience.valueOf(rs.getString("audience")), List.of((String[]) rs.getArray("pincode_prefixes").getArray()),
                        rs.getBoolean("single_use_codes"),
                        java.util.Arrays.stream((Short[]) rs.getArray("days_of_week").getArray()).map(d -> java.time.DayOfWeek.of(d)).toList(),
                        hhmm(rs.getString("window_from")), hhmm(rs.getString("window_until")), rs.getObject("per_person_daily_limit", Integer.class)),
                new PromotionsDtos.PromotionDishes(List.of((UUID[]) rs.getArray("menu_item_ids").getArray()), rs.getObject("buy_quantity", Integer.class),
                        rs.getObject("free_quantity", Integer.class)),
                new PromotionsDtos.PromotionPayment(
                        java.util.Arrays.stream((String[]) rs.getArray("payment_methods").getArray()).map(PromotionsDtos.PaymentMethod::valueOf).toList(),
                        List.of((String[]) rs.getArray("upi_apps").getArray()),
                        java.util.Arrays.stream((String[]) rs.getArray("card_networks").getArray()).map(PromotionsDtos.CardNetwork::valueOf).toList(),
                        List.of((String[]) rs.getArray("card_bin_prefixes").getArray())));
        return new Promotion(rs.getObject("id", UUID.class), terms, PromotionStatus.valueOf(rs.getString("status")), Sql.instant(rs, "activated_at"),
                rs.getLong("version"), Sql.instant(rs, "updated_at"));
    }

    private static PromotionRedemption redemption(ResultSet rs, int i) throws SQLException {
        return new PromotionRedemption(rs.getObject("id", UUID.class), rs.getObject("promotion_id", UUID.class), rs.getObject("person_id", UUID.class),
                rs.getLong("discount_paise"), rs.getLong("subtotal_paise"), rs.getLong("eligible_subtotal_paise"),
                RedemptionStatus.valueOf(rs.getString("status")), rs.getObject("order_id", UUID.class), Sql.instant(rs, "expires_at"),
                Sql.instant(rs, "created_at"), rs.getString("unique_code"));
    }

    /** ISO day numbers as text for CAST(? AS smallint[]). */
    private static String days(NewPromotion p) {
        return "{" + String.join(",", p.eligibility().daysOfWeek().stream().map(d -> String.valueOf(d.getValue())).toList()) + "}";
    }

    /** PostgreSQL gives "15:00:00"; the API speaks "15:00". */
    private static String hhmm(String time) {
        return time == null ? null : time.substring(0, 5);
    }

    /** How many times the person reserved (still counting) or used each promotion since the instant (M28b, per India-time day). */
    Map<UUID, Integer> personCountsSince(UUID person, List<UUID> promotionIds, Instant reservedAfter, Instant since) {
        Map<UUID, Integer> counts = new HashMap<>();
        if (promotionIds.isEmpty()) return counts;
        jdbc.query("SELECT promotion_id, count(*) AS used FROM adv_promotions.redemption WHERE person_id = ? AND promotion_id = ANY(CAST(? AS uuid[])) "
                        + "AND created_at >= ? AND (" + COUNTS + ") GROUP BY promotion_id",
                rs -> {
                    counts.put(rs.getObject("promotion_id", UUID.class), rs.getInt("used"));
                }, person, uuids(promotionIds), Sql.ts(since), Sql.ts(reservedAfter));
        return counts;
    }

    /** M28e payment terms as text arrays: methods, UPI apps, card networks, BIN prefixes. */
    private static String[][] payment(NewPromotion p) {
        PromotionsDtos.PromotionPayment pay = p.payment();
        return new String[][] {pay.methods().stream().map(Enum::name).toArray(String[]::new), pay.upiApps().toArray(String[]::new),
                pay.cardNetworks().stream().map(Enum::name).toArray(String[]::new), pay.cardBinPrefixes().toArray(String[]::new)};
    }

    private static String[] uuids(List<UUID> ids) {
        return ids.stream().map(UUID::toString).toArray(String[]::new);
    }
}
