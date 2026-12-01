package in.craves.subscription.capacity;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.parallel.ResourceLock;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@EnabledIfEnvironmentVariable(named = "SUBSCRIPTION_TEST_JDBC_URL", matches = ".+")
@ResourceLock("disposable-subscription-migration-schema")
class CapacityWeeklyRoomDatabaseTest {
    JdbcTemplate db;
    CapacityService service;
    UUID chef = UUID.randomUUID();

    @BeforeEach void setup() {
        assertEquals("true", System.getenv("CRAVES_DISPOSABLE_TEST_DATABASE"));
        String url = System.getenv("SUBSCRIPTION_TEST_JDBC_URL");
        assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/subscription_schema_test"));
        var ds = new DriverManagerDataSource(url, System.getenv("SUBSCRIPTION_TEST_DB_USER"), System.getenv("SUBSCRIPTION_TEST_DB_PASSWORD"));
        db = new JdbcTemplate(ds);
        assertEquals("subscription_schema_test", db.queryForObject("SELECT current_database()", String.class));
        db.execute("DROP SCHEMA IF EXISTS subscription_schema CASCADE");
        db.execute("DROP TABLE IF EXISTS public.subscription_service_flyway_schema_history");
        Flyway.configure().dataSource(ds).defaultSchema("public").table("subscription_service_flyway_schema_history")
            .locations("classpath:db/migration").load().migrate();
        service = new CapacityService(new CapacityRepository(db), null, null, null, new CapacityProperties(), new ObjectMapper());
    }

    void slotRule(int day, String slot, int subscriptionUnits, boolean sales) {
        db.update("INSERT INTO subscription_schema.chef_capacity_rule(id,chef_identity_id,iso_day_of_week,meal_slot_code,"
            + "total_capacity_units,subscription_capacity_units,sales_enabled,updated_by_identity_id) VALUES (?,?,?,?,?,?,?,?)",
            UUID.randomUUID(), chef, day, slot, 10, subscriptionUnits, sales, chef);
    }

    @Test void noRuleMeansNoRoom() {
        assertFalse(service.hasWeeklyRoom(chef, null, 1, "LUNCH", 1));
    }

    @Test void roomUntilTheSlotLimit() {
        slotRule(1, "LUNCH", 2, true);
        assertTrue(service.hasWeeklyRoom(chef, null, 1, "LUNCH", 2));
        assertFalse(service.hasWeeklyRoom(chef, null, 1, "LUNCH", 3));
        assertFalse(service.hasWeeklyRoom(chef, null, 1, "DINNER", 1));
    }

    @Test void disabledDishHasNoRoom() {
        slotRule(1, "LUNCH", 5, true);
        UUID blocked = UUID.randomUUID();
        db.update("INSERT INTO subscription_schema.chef_menu_item_capacity_rule(id,chef_identity_id,menu_item_id,iso_day_of_week,"
            + "meal_slot_code,max_subscription_units,sales_enabled,updated_by_identity_id) VALUES (?,?,?,1,'LUNCH',3,false,?)",
            UUID.randomUUID(), chef, blocked, chef);
        assertFalse(service.hasWeeklyRoom(chef, blocked, 1, "LUNCH", 1));
        assertTrue(service.hasWeeklyRoom(chef, UUID.randomUUID(), 1, "LUNCH", 1));
        assertTrue(service.hasWeeklyRoom(chef, null, 1, "LUNCH", 1));
    }

    @Test void frozenChefHasNoRoom() {
        slotRule(1, "LUNCH", 5, true);
        db.update("INSERT INTO subscription_schema.chef_capacity_control(chef_identity_id,admin_sales_frozen,freeze_reason,"
            + "frozen_by_identity_id,frozen_at) VALUES (?,true,'test',?,now())", chef, chef);
        assertFalse(service.hasWeeklyRoom(chef, null, 1, "LUNCH", 1));
    }
}
