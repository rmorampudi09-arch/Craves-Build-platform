package in.craves.subscription.custom;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.subscription.capacity.CapacityProperties;
import in.craves.subscription.capacity.CapacityRepository;
import in.craves.subscription.capacity.CapacityService;
import in.craves.subscription.custom.CustomPlanModels.EligibleChef;
import in.craves.subscription.exception.ApiException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.parallel.ResourceLock;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@EnabledIfEnvironmentVariable(named = "SUBSCRIPTION_TEST_JDBC_URL", matches = ".+")
@ResourceLock("disposable-subscription-migration-schema")
class CustomPlanEligibilityDatabaseTest {
    static final double METRES_PER_DEGREE = 111_194.93;
    static final double LAT = 17.4435, LNG = 78.3772;
    JdbcTemplate db;
    CustomPlanEligibility eligibility;
    UUID customer = UUID.randomUUID();
    UUID address;

    @BeforeEach void setup() {
        assertEquals("true", System.getenv("CRAVES_DISPOSABLE_TEST_DATABASE"));
        String url = System.getenv("SUBSCRIPTION_TEST_JDBC_URL");
        assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/subscription_schema_test"));
        var ds = new DriverManagerDataSource(url, System.getenv("SUBSCRIPTION_TEST_DB_USER"), System.getenv("SUBSCRIPTION_TEST_DB_PASSWORD"));
        db = new JdbcTemplate(ds);
        assertEquals("subscription_schema_test", db.queryForObject("SELECT current_database()", String.class));
        dropForeignTables();
        db.execute("DROP SCHEMA IF EXISTS subscription_schema CASCADE");
        db.execute("DROP TABLE IF EXISTS public.subscription_service_flyway_schema_history");
        Flyway.configure().dataSource(ds).defaultSchema("public").table("subscription_service_flyway_schema_history")
            .locations("classpath:db/migration").load().migrate();
        db.execute("CREATE SCHEMA catalog_schema");
        db.execute("CREATE TABLE catalog_schema.kitchen_profile (id UUID PRIMARY KEY, identity_id UUID NOT NULL UNIQUE, "
            + "kitchen_name VARCHAR(160), area_name VARCHAR(160), latitude NUMERIC(10,7), longitude NUMERIC(10,7), status VARCHAR(32) NOT NULL)");
        db.execute("CREATE TABLE public.customer_address (id UUID PRIMARY KEY, identity_id UUID NOT NULL, area_name VARCHAR(160), "
            + "city VARCHAR(120), latitude NUMERIC(9,6), longitude NUMERIC(9,6), is_active BOOLEAN NOT NULL DEFAULT true)");
        db.execute("CREATE TABLE public.customer_profile (identity_id UUID PRIMARY KEY, first_name VARCHAR(100) NOT NULL)");
        eligibility = new CustomPlanEligibility(db,
            new CapacityService(new CapacityRepository(db), null, null, null, new CapacityProperties(), new ObjectMapper()));
        address = UUID.randomUUID();
        db.update("INSERT INTO public.customer_address VALUES (?,?,?,?,?,?,true)", address, customer, "Madhapur", "Hyderabad", LAT, LNG);
        db.update("INSERT INTO public.customer_profile VALUES (?,?)", customer, "Asha");
    }

    @AfterEach void dropForeignTables() {
        db.execute("DROP SCHEMA IF EXISTS catalog_schema CASCADE");
        db.execute("DROP TABLE IF EXISTS public.customer_address");
        db.execute("DROP TABLE IF EXISTS public.customer_profile");
    }

    /** A kitchen north of the customer; a negative unit count means no capacity rule at all. */
    UUID chefAt(double metresNorth, String status, int lunchUnits) {
        UUID chef = UUID.randomUUID();
        db.update("INSERT INTO catalog_schema.kitchen_profile VALUES (?,?,?,?,?,?,?)", UUID.randomUUID(), chef,
            "Kitchen " + chef.toString().substring(0, 4), "Area", LAT + metresNorth / METRES_PER_DEGREE, LNG, status);
        if (lunchUnits >= 0) rule(chef, "LUNCH", lunchUnits);
        return chef;
    }

    void rule(UUID chef, String slot, int subscriptionUnits) {
        db.update("INSERT INTO subscription_schema.chef_capacity_rule(id,chef_identity_id,iso_day_of_week,meal_slot_code,"
            + "total_capacity_units,subscription_capacity_units,sales_enabled,updated_by_identity_id) VALUES (?,?,2,?,10,?,true,?)",
            UUID.randomUUID(), chef, slot, subscriptionUnits, chef);
    }

    List<EligibleChef> lunch() { return eligibility.chefsFor(customer, address, 2, "LUNCH"); }

    @Test void chefInsideFiveKmWithARuleIsListed() {
        UUID near = chefAt(1_000, "ACTIVE", 3), far = chefAt(4_900, "ACTIVE", 3);
        List<EligibleChef> found = lunch();
        assertEquals(List.of(near, far), found.stream().map(EligibleChef::chefIdentityId).toList());
        assertTrue(Math.abs(found.get(0).distanceMeters() - 1_000) < 30);
        assertFalse(found.get(0).full());
        assertTrue(found.get(0).blockedMenuItemIds().isEmpty());
    }

    @Test void chefWithoutARuleForThatSlotIsNotListed() {
        UUID chef = chefAt(1_000, "ACTIVE", -1);
        rule(chef, "DINNER", 3);
        assertTrue(lunch().isEmpty());
    }

    @Test void chefBeyondFiveKmIsNotListed() {
        chefAt(5_100, "ACTIVE", 3);
        assertTrue(lunch().isEmpty());
    }

    @Test void fullChefIsListedAsFull() {
        chefAt(1_000, "ACTIVE", 0);
        List<EligibleChef> found = lunch();
        assertEquals(1, found.size());
        assertTrue(found.get(0).full());
    }

    @Test void dishWithZeroLimitIsListedAsBlocked() {
        UUID chef = chefAt(1_000, "ACTIVE", 3);
        UUID zero = UUID.randomUUID(), off = UUID.randomUUID(), fine = UUID.randomUUID();
        for (Object[] d : new Object[][] {{zero, 0, true}, {off, 5, false}, {fine, 5, true}}) {
            db.update("INSERT INTO subscription_schema.chef_menu_item_capacity_rule(id,chef_identity_id,menu_item_id,iso_day_of_week,"
                + "meal_slot_code,max_subscription_units,sales_enabled,updated_by_identity_id) VALUES (?,?,?,2,'LUNCH',?,?,?)",
                UUID.randomUUID(), chef, d[0], d[1], d[2], chef);
        }
        assertEquals(Set.of(zero, off), new HashSet<>(lunch().get(0).blockedMenuItemIds()));
    }

    @Test void inactiveKitchenIsNotListed() {
        chefAt(1_000, "PAUSED", 3);
        assertTrue(lunch().isEmpty());
    }

    @Test void anotherCustomersAddressIsRefused() {
        ApiException e = assertThrows(ApiException.class, () -> eligibility.chefsFor(UUID.randomUUID(), address, 2, "LUNCH"));
        assertEquals("DELIVERY_ADDRESS_REQUIRED", e.getCode());
    }

    @Test void nameAndAreaComeFromProfileAndAddress() {
        assertArrayEquals(new String[] {"Asha", "Madhapur"}, eligibility.customerNameAndArea(customer, address).orElseThrow());
        db.update("UPDATE public.customer_address SET area_name = NULL");
        assertEquals("Hyderabad", eligibility.customerNameAndArea(customer, address).orElseThrow()[1]);
        assertTrue(eligibility.customerNameAndArea(UUID.randomUUID(), address).isEmpty());
    }

    @Test void inactiveAddressHasNoNameAndArea() {
        db.update("UPDATE public.customer_address SET is_active = false WHERE id = ?", address);
        assertTrue(eligibility.customerNameAndArea(customer, address).isEmpty());
    }
}
