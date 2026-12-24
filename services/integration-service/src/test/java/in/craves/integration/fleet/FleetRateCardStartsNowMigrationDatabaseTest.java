package in.craves.integration.fleet;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.json.JsonMapper;
import in.craves.integration.fleet.FleetPolicyStore.RateCard;
import in.craves.integration.fleet.pay.FleetPay;
import java.time.YearMonth;
import java.time.ZoneId;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * V213 starts the owner's rider pay of 24 Dec 2026 at once in place of the card in force, and every later card still needs its
 * 14 days (a disposable Postgres, as FleetDatabase).
 */
@EnabledIfEnvironmentVariable(named = "LEDGER_TEST_JDBC_URL", matches = ".+")
class FleetRateCardStartsNowMigrationDatabaseTest {
    /** Versions are named for the IST month, as FleetPolicyStore.nextVersion names them. */
    final String version = YearMonth.now(ZoneId.of("Asia/Kolkata")) + "-v1";
    DataSource dataSource;
    JdbcTemplate db;

    @BeforeEach
    void freshDatabase() {
        String url = System.getenv("LEDGER_TEST_JDBC_URL");
        assertThat(url).matches("jdbc:postgresql://localhost:[0-9]+/chef_ledger_test");
        assertThat(System.getenv("CRAVES_DISPOSABLE_TEST_DATABASE")).isEqualTo("true");
        dataSource = new DriverManagerDataSource(url, System.getenv("LEDGER_TEST_DB_USER"), System.getenv("LEDGER_TEST_DB_PASSWORD"));
        db = new JdbcTemplate(dataSource);
        db.execute("DROP SCHEMA IF EXISTS fleet_schema CASCADE");
        db.execute("DROP SCHEMA IF EXISTS payment_schema CASCADE");
        db.execute("DROP SCHEMA IF EXISTS delivery_schema CASCADE");
    }

    @Test
    void theNewPayStartsAtOnceAndEveryLaterCardStillNeedsItsNotice() {
        migrateTo("212");
        // Riders have terms: the first card ever may start at once, as in production.
        db.update("UPDATE fleet_schema.rate_card SET status = 'PUBLISHED', published_at = now(), effective_from = now() - INTERVAL '1 day' "
            + "WHERE version = '2026-10-v1'");

        migrateTo("213");

        RateCard card = new FleetPolicyStore(db, JsonMapper.builder().findAndAddModules().build()).currentRateCard().orElseThrow();
        assertThat(card).extracting(RateCard::version, RateCard::draft, RateCard::basePaise, RateCard::baseDropM, RateCard::dropPerKmPaise,
                RateCard::pickupPerKmPaise, RateCard::waitFreeMinutes, RateCard::waitPerMinutePaise, RateCard::slotGuaranteePerHourPaise,
                RateCard::cancellationFeePaise, RateCard::returnPerKmPaise, RateCard::unreachableWaitMinutes, RateCard::rainTopUpPaise)
            .containsExactly(version, false, 4000L, 3000, 700L, 0L, 10, 200L, 0L, 2000L, 0L, 10, 0L);
        assertThat(FleetPay.quote(card, 3000, 5000).totalPaise()).as("₹40 up to 3 km, however far the kitchen is").isEqualTo(4000);
        assertThat(FleetPay.quote(card, 5000, 0).totalPaise()).as("₹40 and 2 km at ₹7").isEqualTo(5400);

        // The notice trigger is back on: a published card never changes, and the next one needs 14 days.
        assertThat(db.queryForObject("SELECT tgenabled FROM pg_trigger WHERE tgname = 'rate_card_notice' AND tgrelid = "
            + "'fleet_schema.rate_card'::regclass", String.class)).isEqualTo("O");
        assertThatThrownBy(() -> db.update("UPDATE fleet_schema.rate_card SET base_paise = 1 WHERE version = ?", version))
            .isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("cannot change");
        assertThatThrownBy(() -> db.update("""
            DO $$
            DECLARE c fleet_schema.rate_card%ROWTYPE;
            BEGIN
                SELECT * INTO c FROM fleet_schema.rate_card WHERE version = '2026-10-v1';
                c.version := '2099-01-v1'; c.effective_from := now();
                INSERT INTO fleet_schema.rate_card VALUES (c.*);
            END $$""")).isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("at least 14 days");
    }

    @Test
    void aDatabaseWithNoCardInForceIsLeftAlone() {
        migrateTo("213");
        assertThat(db.queryForList("SELECT version || ' ' || status FROM fleet_schema.rate_card", String.class))
            .containsExactly("2026-10-v1 DRAFT");
    }

    private void migrateTo(String target) {
        Flyway.configure().dataSource(dataSource).schemas("payment_schema").defaultSchema("payment_schema")
            .locations("classpath:db/migration").target(target).load().migrate();
    }
}
