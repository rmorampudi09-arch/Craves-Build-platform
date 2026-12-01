package in.craves.subscription.custom;

import in.craves.subscription.custom.CustomPlanModels.MealRow;
import in.craves.subscription.custom.CustomPlanModels.MealStatus;
import in.craves.subscription.custom.CustomPlanModels.NewMeal;
import in.craves.subscription.custom.CustomPlanModels.RequestRow;
import in.craves.subscription.custom.CustomPlanModels.RequestStatus;
import in.craves.subscription.custom.CustomPlanModels.SuggestionRow;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** All SQL for custom meal plan requests: requests, their meals, suggestions and the audit trail. */
@Repository
public class CustomPlanRepository {
    private static final String S = "subscription_schema.";
    private static final String REQUEST_COLUMNS = "id, customer_identity_id, customer_first_name, customer_area,"
        + " delivery_address_id, billing_period, status, close_reason, currency, pay_by, created_at";
    private static final String MEAL_COLUMNS = "m.id, m.request_id, m.iso_day_of_week, m.meal_slot_code, m.chef_identity_id,"
        + " m.kitchen_id, m.kitchen_name, m.menu_item_id, m.item_name, m.quantity, m.unit_price, m.status, m.answer_by,"
        + " m.replacement_used, m.suggestion_used";
    private static final String SUGGESTION_COLUMNS = "id, meal_id, menu_item_id, item_name, unit_price, iso_day_of_week,"
        + " meal_slot_code, swap_with_meal_id, note, status";
    private static final String OPEN_SUGGESTION = "status IN ('WAITING_CUSTOMER','WAITING_OTHER_CHEF')";

    private final JdbcTemplate jdbc;

    public CustomPlanRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<RequestRow> findByEnrollmentKey(UUID customer, String key) {
        return jdbc.query("SELECT " + REQUEST_COLUMNS + " FROM " + S + "plan_request WHERE customer_identity_id = ? AND enrollment_key = ?",
            this::request, customer, key).stream().findFirst();
    }

    /** A second open request for the customer raises DuplicateKeyException. */
    public RequestRow insertRequest(UUID customer, String firstName, String area, UUID addressId, String billingPeriod,
                                    String enrollmentKey) {
        return jdbc.queryForObject("INSERT INTO " + S + "plan_request (id, customer_identity_id, customer_first_name, customer_area,"
                + " delivery_address_id, billing_period, status, enrollment_key) VALUES (?, ?, ?, ?, ?, ?, 'WAITING', ?)"
                + " RETURNING " + REQUEST_COLUMNS,
            this::request, UUID.randomUUID(), customer, firstName, area, addressId, billingPeriod, enrollmentKey);
    }

    public UUID insertMeal(UUID requestId, NewMeal meal, Instant answerBy, boolean replacementUsed, UUID replacesMealId) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO " + S + "plan_request_meal (id, request_id, iso_day_of_week, meal_slot_code, chef_identity_id,"
                + " kitchen_id, kitchen_name, menu_item_id, item_name, quantity, unit_price, status, answer_by,"
                + " replacement_used, replaces_meal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING_CHEF', ?, ?, ?)",
            id, requestId, meal.isoDayOfWeek(), meal.mealSlotCode(), meal.chefIdentityId(), meal.kitchenId(),
            meal.kitchenName(), meal.menuItemId(), meal.itemName(), meal.quantity(), meal.unitPrice(),
            ts(answerBy), replacementUsed, replacesMealId);
        return id;
    }

    /** Every write path calls this first, inside its transaction. */
    public Optional<RequestRow> lockRequest(UUID requestId) {
        return jdbc.query("SELECT " + REQUEST_COLUMNS + " FROM " + S + "plan_request WHERE id = ? FOR UPDATE",
            this::request, requestId).stream().findFirst();
    }

    public Optional<RequestRow> findRequest(UUID requestId) {
        return jdbc.query("SELECT " + REQUEST_COLUMNS + " FROM " + S + "plan_request WHERE id = ?",
            this::request, requestId).stream().findFirst();
    }

    public List<RequestRow> listForCustomer(UUID customer, int limit) {
        return jdbc.query("SELECT " + REQUEST_COLUMNS + " FROM " + S + "plan_request WHERE customer_identity_id = ?"
            + " ORDER BY created_at DESC LIMIT ?", this::request, customer, limit);
    }

    public List<MealRow> liveMeals(UUID requestId) {
        return jdbc.query("SELECT " + MEAL_COLUMNS + " FROM " + S + "plan_request_meal m WHERE m.request_id = ?"
            + " AND m.status <> 'REPLACED' ORDER BY m.iso_day_of_week,"
            + " CASE m.meal_slot_code WHEN 'BREAKFAST' THEN 1 WHEN 'LUNCH' THEN 2 ELSE 3 END", this::meal, requestId);
    }

    public Optional<MealRow> findMeal(UUID requestId, UUID mealId) {
        return jdbc.query("SELECT " + MEAL_COLUMNS + " FROM " + S + "plan_request_meal m WHERE m.request_id = ? AND m.id = ?",
            this::meal, requestId, mealId).stream().findFirst();
    }

    public boolean moveMeal(UUID mealId, MealStatus from, MealStatus to, Instant answerBy) {
        return jdbc.update("UPDATE " + S + "plan_request_meal SET status = ?, answer_by = ?, updated_at = now()"
            + " WHERE id = ? AND status = ?", to.name(), ts(answerBy), mealId, from.name()) == 1;
    }

    public void markSuggestionUsed(UUID mealId) {
        jdbc.update("UPDATE " + S + "plan_request_meal SET suggestion_used = TRUE, updated_at = now() WHERE id = ?", mealId);
    }

    public void applyDish(UUID mealId, UUID menuItemId, String itemName, BigDecimal unitPrice) {
        jdbc.update("UPDATE " + S + "plan_request_meal SET menu_item_id = ?, item_name = ?, unit_price = ?, updated_at = now()"
            + " WHERE id = ?", menuItemId, itemName, unitPrice, mealId);
    }

    public void applySlot(UUID mealId, int isoDayOfWeek, String mealSlotCode) {
        jdbc.update("UPDATE " + S + "plan_request_meal SET iso_day_of_week = ?, meal_slot_code = ?, updated_at = now()"
            + " WHERE id = ?", isoDayOfWeek, mealSlotCode, mealId);
    }

    /** A second open suggestion on the same meal raises DuplicateKeyException. */
    public UUID insertSuggestion(UUID mealId, UUID menuItemId, String itemName, BigDecimal unitPrice, Integer isoDayOfWeek,
                                 String mealSlotCode, UUID swapWithMealId, String note) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO " + S + "plan_request_suggestion (id, meal_id, menu_item_id, item_name, unit_price,"
                + " iso_day_of_week, meal_slot_code, swap_with_meal_id, note, status)"
                + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING_CUSTOMER')",
            id, mealId, menuItemId, itemName, unitPrice, isoDayOfWeek, mealSlotCode, swapWithMealId, note);
        return id;
    }

    public Optional<SuggestionRow> openSuggestionForMeal(UUID mealId) {
        return jdbc.query("SELECT " + SUGGESTION_COLUMNS + " FROM " + S + "plan_request_suggestion WHERE meal_id = ? AND "
            + OPEN_SUGGESTION, this::suggestion, mealId).stream().findFirst();
    }

    public Optional<SuggestionRow> openSwapTargeting(UUID targetMealId) {
        return jdbc.query("SELECT " + SUGGESTION_COLUMNS + " FROM " + S + "plan_request_suggestion WHERE swap_with_meal_id = ? AND "
            + OPEN_SUGGESTION, this::suggestion, targetMealId).stream().findFirst();
    }

    /** Any status; only suggestions on meals of this request. */
    public Optional<SuggestionRow> findSuggestion(UUID requestId, UUID suggestionId) {
        return jdbc.query("SELECT " + SUGGESTION_COLUMNS + " FROM " + S + "plan_request_suggestion WHERE id = ? AND meal_id IN"
            + " (SELECT id FROM " + S + "plan_request_meal WHERE request_id = ?)", this::suggestion, suggestionId, requestId)
            .stream().findFirst();
    }

    /** Asking meals plus swap targets of this request's open suggestions. */
    public Set<UUID> mealsInAnOpenSuggestion(UUID requestId) {
        Set<UUID> ids = new HashSet<>();
        jdbc.query("SELECT s.meal_id, s.swap_with_meal_id FROM " + S + "plan_request_suggestion s"
                + " JOIN " + S + "plan_request_meal m ON m.id = s.meal_id WHERE m.request_id = ?"
                + " AND s.status IN ('WAITING_CUSTOMER','WAITING_OTHER_CHEF')",
            (rs, row) -> {
                ids.add(rs.getObject("meal_id", UUID.class));
                UUID target = rs.getObject("swap_with_meal_id", UUID.class);
                if (target != null) ids.add(target);
                return null;
            }, requestId);
        return ids;
    }

    public boolean moveSuggestion(UUID suggestionId, String from, String to) {
        return jdbc.update("UPDATE " + S + "plan_request_suggestion SET status = ?, updated_at = now() WHERE id = ? AND status = ?",
            to, suggestionId, from) == 1;
    }

    /** Only from WAITING or READY_TO_PAY; also expires the request's open suggestions. */
    public boolean closeRequest(UUID requestId, RequestStatus to, String closeReason) {
        boolean closed = jdbc.update("UPDATE " + S + "plan_request SET status = ?, close_reason = ?, closed_at = now(), updated_at = now()"
            + " WHERE id = ? AND status IN ('WAITING','READY_TO_PAY')", to.name(), closeReason, requestId) == 1;
        if (closed) {
            jdbc.update("UPDATE " + S + "plan_request_suggestion SET status = 'EXPIRED', updated_at = now()"
                + " WHERE " + OPEN_SUGGESTION + " AND meal_id IN (SELECT id FROM " + S + "plan_request_meal WHERE request_id = ?)",
                requestId);
        }
        return closed;
    }

    public boolean markReadyToPay(UUID requestId, Instant payBy) {
        return jdbc.update("UPDATE " + S + "plan_request SET status = 'READY_TO_PAY', pay_by = ?, updated_at = now()"
            + " WHERE id = ? AND status = 'WAITING'", ts(payBy), requestId) == 1;
    }

    public List<UUID> requestIdsForChef(UUID chef, int limit) {
        return jdbc.query("SELECT m.request_id FROM " + S + "plan_request_meal m JOIN " + S + "plan_request r ON r.id = m.request_id"
                + " WHERE m.chef_identity_id = ? GROUP BY m.request_id ORDER BY max(r.created_at) DESC LIMIT ?",
            (rs, row) -> rs.getObject(1, UUID.class), chef, limit);
    }

    public List<UUID> chefsOf(UUID requestId) {
        return jdbc.query("SELECT DISTINCT chef_identity_id FROM " + S + "plan_request_meal WHERE request_id = ? AND status <> 'REPLACED'",
            (rs, row) -> rs.getObject(1, UUID.class), requestId);
    }

    public List<MealRow> overdueMeals(Instant now, int limit) {
        return jdbc.query("SELECT " + MEAL_COLUMNS + " FROM " + S + "plan_request_meal m JOIN " + S + "plan_request r ON r.id = m.request_id"
            + " WHERE m.status IN ('WAITING_CHEF','SUGGESTED','SWAP_ASKED','REJECTED') AND m.answer_by <= ? AND r.status = 'WAITING'"
            + " ORDER BY m.answer_by LIMIT ?", this::meal, ts(now), limit);
    }

    /** Live meals of open requests whose chef has no active kitchen any more. */
    public List<MealRow> mealsOfInactiveKitchens(int limit) {
        return jdbc.query("SELECT " + MEAL_COLUMNS + " FROM " + S + "plan_request_meal m JOIN " + S + "plan_request r ON r.id = m.request_id"
            + " WHERE m.status IN ('WAITING_CHEF','ACCEPTED') AND r.status = 'WAITING' AND NOT EXISTS"
            + " (SELECT 1 FROM catalog_schema.kitchen_profile k WHERE k.identity_id = m.chef_identity_id AND k.status = 'ACTIVE')"
            + " ORDER BY m.created_at LIMIT ?", this::meal, limit);
    }

    public List<UUID> overduePayments(Instant now, int limit) {
        return jdbc.query("SELECT id FROM " + S + "plan_request WHERE status = 'READY_TO_PAY' AND pay_by <= ? ORDER BY pay_by LIMIT ?",
            (rs, row) -> rs.getObject(1, UUID.class), ts(now), limit);
    }

    public void recordEvent(UUID requestId, UUID mealId, UUID actor, String actorRole, String action, String detailJson) {
        jdbc.update("INSERT INTO " + S + "plan_request_event (id, request_id, meal_id, actor_identity_id, actor_role, action, detail)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?::jsonb)", UUID.randomUUID(), requestId, mealId, actor, actorRole, action, detailJson);
    }

    private RequestRow request(ResultSet rs, int row) throws SQLException {
        return new RequestRow(rs.getObject("id", UUID.class), rs.getObject("customer_identity_id", UUID.class),
            rs.getString("customer_first_name"), rs.getString("customer_area"), rs.getObject("delivery_address_id", UUID.class),
            rs.getString("billing_period"), RequestStatus.valueOf(rs.getString("status")), rs.getString("close_reason"),
            rs.getString("currency"), instant(rs.getTimestamp("pay_by")), instant(rs.getTimestamp("created_at")));
    }

    private MealRow meal(ResultSet rs, int row) throws SQLException {
        return new MealRow(rs.getObject("id", UUID.class), rs.getObject("request_id", UUID.class), rs.getInt("iso_day_of_week"),
            rs.getString("meal_slot_code"), rs.getObject("chef_identity_id", UUID.class), rs.getObject("kitchen_id", UUID.class),
            rs.getString("kitchen_name"), rs.getObject("menu_item_id", UUID.class), rs.getString("item_name"),
            rs.getInt("quantity"), rs.getBigDecimal("unit_price"), MealStatus.valueOf(rs.getString("status")),
            instant(rs.getTimestamp("answer_by")), rs.getBoolean("replacement_used"), rs.getBoolean("suggestion_used"));
    }

    private SuggestionRow suggestion(ResultSet rs, int row) throws SQLException {
        int day = rs.getInt("iso_day_of_week");
        Integer isoDay = rs.wasNull() ? null : day;
        return new SuggestionRow(rs.getObject("id", UUID.class), rs.getObject("meal_id", UUID.class),
            rs.getObject("menu_item_id", UUID.class), rs.getString("item_name"), rs.getBigDecimal("unit_price"), isoDay,
            rs.getString("meal_slot_code"), rs.getObject("swap_with_meal_id", UUID.class), rs.getString("note"),
            rs.getString("status"));
    }

    private static Timestamp ts(Instant value) {
        return value == null ? null : Timestamp.from(value);
    }

    private static Instant instant(Timestamp value) {
        return value == null ? null : value.toInstant();
    }
}
