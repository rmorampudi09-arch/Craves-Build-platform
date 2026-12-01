package in.craves.subscription.custom;

import in.craves.subscription.capacity.CapacityService;
import in.craves.subscription.custom.CustomPlanModels.EligibleChef;
import in.craves.subscription.custom.CustomPlanModels.KitchenRef;
import in.craves.subscription.exception.ApiException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Which chefs near an address can take a meal on a weekday and slot, and whether a chef still has room. */
@Component
public class CustomPlanEligibility {
    private static final int RADIUS_METRES = 10_000;
    // Same great-circle expression as SubscriptionRepository.metresBetween (a = the address, kp = the kitchen).
    private static final String DISTANCE = "(12742000 * asin(sqrt(power(sin(radians(kp.latitude - a.latitude) / 2), 2)"
        + " + cos(radians(a.latitude)) * cos(radians(kp.latitude)) * power(sin(radians(kp.longitude - a.longitude) / 2), 2))))";

    private final JdbcTemplate jdbc;
    private final CapacityService capacity;

    public CustomPlanEligibility(JdbcTemplate jdbc, CapacityService capacity) {
        this.jdbc = jdbc;
        this.capacity = capacity;
    }

    public List<EligibleChef> chefsFor(UUID customerIdentityId, UUID addressId, int isoDayOfWeek, String mealSlotCode) {
        Boolean own = jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM public.customer_address WHERE id = ? AND identity_id = ? AND is_active"
                + " AND latitude IS NOT NULL AND longitude IS NOT NULL)", Boolean.class, addressId, customerIdentityId);
        if (!Boolean.TRUE.equals(own)) {
            throw ApiException.badRequest("DELIVERY_ADDRESS_REQUIRED", "Choose one of your saved delivery addresses");
        }
        record Row(UUID chef, UUID kitchen, String name, int metres) {}
        List<Row> rows = jdbc.query(
            "SELECT kp.identity_id, kp.id, kp.kitchen_name, " + DISTANCE + " AS metres"
                + " FROM public.customer_address a JOIN catalog_schema.kitchen_profile kp ON kp.status = 'ACTIVE'"
                + " AND kp.latitude IS NOT NULL AND kp.longitude IS NOT NULL"
                + " WHERE a.id = ? AND " + DISTANCE + " <= ?"
                + " AND EXISTS (SELECT 1 FROM subscription_schema.chef_capacity_rule r WHERE r.chef_identity_id = kp.identity_id"
                + " AND r.iso_day_of_week = ? AND r.meal_slot_code = ?) ORDER BY metres, kp.kitchen_name",
            (rs, n) -> new Row(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getString(3), (int) Math.round(rs.getDouble(4))),
            addressId, RADIUS_METRES, isoDayOfWeek, mealSlotCode);
        return rows.stream().map(r -> new EligibleChef(r.chef(), r.kitchen(), r.name(), r.metres(),
            !capacity.hasWeeklyRoom(r.chef(), null, isoDayOfWeek, mealSlotCode, 1),
            jdbc.queryForList("SELECT menu_item_id FROM subscription_schema.chef_menu_item_capacity_rule"
                + " WHERE chef_identity_id = ? AND iso_day_of_week = ? AND meal_slot_code = ?"
                + " AND (NOT sales_enabled OR max_subscription_units = 0)", UUID.class, r.chef(), isoDayOfWeek, mealSlotCode)
        )).toList();
    }

    public Optional<KitchenRef> kitchenOf(UUID chefIdentityId) {
        return jdbc.query("SELECT id, kitchen_name, identity_id FROM catalog_schema.kitchen_profile"
                + " WHERE identity_id = ? AND status = 'ACTIVE'",
            (rs, n) -> new KitchenRef(rs.getObject(1, UUID.class), rs.getString(2), rs.getObject(3, UUID.class)),
            chefIdentityId).stream().findFirst();
    }

    public boolean hasRoom(UUID chef, UUID menuItemId, int isoDayOfWeek, String mealSlotCode, int units) {
        return capacity.hasWeeklyRoom(chef, menuItemId, isoDayOfWeek, mealSlotCode, units);
    }

    /** Returns {first name, area}; the area is the address's area_name, else its city. */
    public Optional<String[]> customerNameAndArea(UUID customerIdentityId, UUID addressId) {
        return jdbc.query("SELECT p.first_name, COALESCE(NULLIF(btrim(a.area_name), ''), a.city)"
                + " FROM public.customer_profile p JOIN public.customer_address a ON a.identity_id = p.identity_id"
                + " WHERE p.identity_id = ? AND a.id = ? AND a.is_active",
            (rs, n) -> new String[] {rs.getString(1), rs.getString(2)}, customerIdentityId, addressId).stream().findFirst();
    }
}
