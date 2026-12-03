package in.craves.integration.refund;

import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(named="REFUND_TEST_JDBC_URL",matches=".+")
class RefundMigrationDatabaseTest {
    @Test void upgradePreservesAttemptedDeadLetterErrorAndPublishedFailureWithoutGrantingDispatch() {
        String url=System.getenv("REFUND_TEST_JDBC_URL");
        assertEquals("true",System.getenv("CRAVES_REFUND_DISPOSABLE_DATABASE"));
        assertTrue(url.matches("jdbc:postgresql://localhost:[0-9]+/craves_refund_test"));
        var ds=new DriverManagerDataSource(url,System.getenv("REFUND_TEST_DB_USER"),System.getenv("REFUND_TEST_DB_PASSWORD"));
        var jdbc=new JdbcTemplate(ds);assertEquals("craves_refund_test",jdbc.queryForObject("SELECT current_database()",String.class));
        jdbc.execute("DROP SCHEMA IF EXISTS payment_schema CASCADE");jdbc.execute("DROP SCHEMA IF EXISTS delivery_schema CASCADE");
        Flyway.configure().dataSource(ds).defaultSchema("payment_schema").schemas("payment_schema")
            .locations("classpath:db/migration").target("133").load().migrate();
        UUID id=UUID.randomUUID(),event=UUID.randomUUID();
        jdbc.update("INSERT INTO payment_schema.refund(id,refund_ref,amount,currency,status,attempt_count,last_error,provider) VALUES (?, ?, 12.34,'INR','DEAD_LETTER',8,'Historical unknown HTTP 400','RAZORPAY')",id,"CRV"+id.toString().replace("-",""));
        String oldKey="REFUND_STATUS_CHANGED:"+id+":REFUND_FAILED:FAILED";
        jdbc.update("""
            INSERT INTO payment_schema.refund_status_outbox(id,event_key,aggregate_id,event_type,event_version,
              correlation_id,causation_id,subject,payload,status,published_at)
            VALUES (?, ?, ?, 'REFUND_STATUS_CHANGED','1.0',?,?,?,'{"data":{"status":"REFUND_FAILED"}}','PUBLISHED',now())
            """,event,oldKey,id,UUID.randomUUID(),UUID.randomUUID(),UUID.randomUUID());
        var before=jdbc.queryForMap("SELECT status,attempt_count,last_error,provider_payload,created_at,updated_at FROM payment_schema.refund WHERE id=?",id);
        var beforeEvent=jdbc.queryForMap("SELECT * FROM payment_schema.refund_status_outbox WHERE id=?",event);
        var latest=Flyway.configure().dataSource(ds).defaultSchema("payment_schema").schemas("payment_schema").locations("classpath:db/migration").load();
        assertEquals("133",latest.info().current().getVersion().getVersion());
        var pending=java.util.Arrays.stream(latest.info().pending()).map(m->m.getVersion().getVersion()).toList();
        // V134 is the separately reviewed manual channel; V135 has never existed.
        // V146 adds empty review storage; V149 adds bank directory labels; V150 adds an outbox index; V151 adds idempotency storage; V152-V187 add and extend the separate fleet_schema (V183 slot booking, V184 policy 2026-11-v2, V185 withdraws its copy, V186 lets a dispatch policy run with no limit on rounds, V187 publishes the riders-first policy) and delivery dispatch timing. V188 adds M24a promotion checkout funding. V189 adds M24d company share checkout funding. V190 adds M24d company share refund credits and capture confirmation. V191 adds the courier booking journal. V192 makes the dispatch policy notice trigger cover every rules column. V195 adds the shared courier breaker row and V196 a column on it. V197 adds the fleet stage's next look time. V198 adds the dispatch policy's search rings. V199 adds the empty courier charge, invoice and billing-setting tables. V200 adds the referral binding's refresh_requested flag. None may change historical refund rows. V201 adds the Cashfree payout transfer attempt number (a new table only). V202 lets a chef bank request hold a UPI ID (no IFSC). V203 lets the manual settlement journal name the automatic payout service as its actor. V204 adds the payee bank-name check record (a new table only). V205 adds the record of bank names shown to payees (a new table only).
        assertEquals(java.util.List.of("134","136","137","138","139","140","141","142","143","144","145","146","147","148","149","150","151","152","153","154","155","156","157","158","159","160","161","162","163","164","165","166","167","168","169","170","171","172","173","174","175","176","177","178","179","180","182","183","184","185","186","187","188","189","190","191","192","193","194","195","196","197","198","199","200","201","202","203","204","205"),pending);
        assertEquals(pending.size(),latest.migrate().migrationsExecuted);latest.validate();assertEquals(0,latest.migrate().migrationsExecuted);
        assertEquals(before,jdbc.queryForMap("SELECT status,attempt_count,last_error,provider_payload,created_at,updated_at FROM payment_schema.refund WHERE id=?",id));
        assertEquals(beforeEvent,jdbc.queryForMap("SELECT * FROM payment_schema.refund_status_outbox WHERE id=?",event));
        assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM payment_schema.refund_sandbox_context_review",Integer.class));
        assertFalse(Boolean.TRUE.equals(jdbc.queryForObject("SELECT payment_schema.refund_verified_cashfree_sandbox(?)",Boolean.class,id)));
        assertNull(jdbc.queryForObject("SELECT dispatch_protocol FROM payment_schema.refund WHERE id=?",String.class,id));
        assertThrows(RuntimeException.class,()->jdbc.update("""
            UPDATE payment_schema.refund SET dispatch_protocol='RAZORPAY_REFUND_IDEMPOTENCY_V1',dispatch_request_body='{}',
             dispatch_request_sha256=encode(sha256(convert_to('{}','UTF8')),'hex'),dispatch_started_at=now() WHERE id=?
            """,id));
    }
}
