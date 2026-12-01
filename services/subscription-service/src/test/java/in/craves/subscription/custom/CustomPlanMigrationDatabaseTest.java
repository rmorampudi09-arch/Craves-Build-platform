package in.craves.subscription.custom;

import static org.junit.jupiter.api.Assertions.*;

import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.parallel.ResourceLock;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** Custom plan request tables: one open request per customer, weekdays 1 to 6 only. */
@EnabledIfEnvironmentVariable(named="SUBSCRIPTION_TEST_JDBC_URL",matches=".+")
@ResourceLock("disposable-subscription-migration-schema")
class CustomPlanMigrationDatabaseTest {
    JdbcTemplate db;
    UUID customer=UUID.randomUUID();

    @BeforeEach void setup() {
        assertEquals("true",System.getenv("CRAVES_DISPOSABLE_TEST_DATABASE"));
        String url=System.getenv("SUBSCRIPTION_TEST_JDBC_URL");assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/subscription_schema_test"));
        var ds=new DriverManagerDataSource(url,System.getenv("SUBSCRIPTION_TEST_DB_USER"),System.getenv("SUBSCRIPTION_TEST_DB_PASSWORD"));
        db=new JdbcTemplate(ds);
        assertEquals("subscription_schema_test",db.queryForObject("SELECT current_database()",String.class));
        db.execute("DROP SCHEMA IF EXISTS subscription_schema CASCADE");db.execute("DROP TABLE IF EXISTS public.subscription_service_flyway_schema_history");
        Flyway.configure().dataSource(ds).defaultSchema("public").table("subscription_service_flyway_schema_history").locations("classpath:db/migration").load().migrate();
    }

    UUID insertRequest(String status) {
        UUID id=UUID.randomUUID();
        db.update("INSERT INTO subscription_schema.plan_request(id,customer_identity_id,customer_first_name,delivery_address_id,billing_period,status,enrollment_key) VALUES (?,?,'Asha',?,'WEEKLY',?,?)",
            id,customer,UUID.randomUUID(),status,"key-"+id);
        return id;
    }

    @Test void secondOpenRequestForTheSameCustomerIsRefused() {
        insertRequest("WAITING");
        assertThrows(DuplicateKeyException.class,()->insertRequest("WAITING"));
    }

    @Test void aClosedRequestDoesNotBlockANewOne() {
        insertRequest("CANCELLED");
        assertDoesNotThrow(()->insertRequest("WAITING"));
    }

    @Test void daySevenIsRefused() {
        UUID request=insertRequest("WAITING");
        assertThrows(DataIntegrityViolationException.class,()->db.update(
            "INSERT INTO subscription_schema.plan_request_meal(id,request_id,iso_day_of_week,meal_slot_code,chef_identity_id,kitchen_id,kitchen_name,menu_item_id,item_name,quantity,unit_price,status) VALUES (?,?,7,'LUNCH',?,?,'K',?,'Dal',1,100,'WAITING_CHEF')",
            UUID.randomUUID(),request,UUID.randomUUID(),UUID.randomUUID(),UUID.randomUUID()));
    }
}
