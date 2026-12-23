package in.craves.notification.repository;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.notification.api.CreateNotificationRequest;
import in.craves.notification.delivery.NotificationDeliveryRepository;
import in.craves.notification.domain.NotificationChannel;
import in.craves.notification.service.ImportantEmailPolicyProperties;
import in.craves.notification.service.NotificationService;
import in.craves.notification.service.PushPolicyProperties;
import in.craves.notification.service.SmsPolicyProperties;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** The PUSH copy of an in-app notice, on the disposable pdf_module_test database like the other notification DB tests. */
@EnabledIfEnvironmentVariable(named = "DOCUMENT_TEST_JDBC_URL", matches = ".+")
class PushCopyDbTest {
    private final UUID me = UUID.randomUUID();
    private final UUID order = UUID.randomUUID();
    private JdbcTemplate jdbc;
    private NotificationRepository repository;
    private NotificationService service;

    @BeforeEach
    void setUp() {
        String url = System.getenv("DOCUMENT_TEST_JDBC_URL");
        assertTrue(url.startsWith("jdbc:postgresql://localhost:") && url.endsWith("/pdf_module_test"),
            "Refusing any database except the disposable local pdf_module_test");
        var data = new DriverManagerDataSource(url, System.getenv("DOCUMENT_TEST_DB_USER"), System.getenv("DOCUMENT_TEST_DB_PASSWORD"));
        jdbc = new JdbcTemplate(data);
        jdbc.execute("DROP SCHEMA IF EXISTS notification_schema CASCADE");
        jdbc.execute("DROP TABLE IF EXISTS public.flyway_schema_history");
        Flyway.configure().dataSource(data).locations("classpath:db/migration").load().migrate();
        repository = new NotificationRepository(new NamedParameterJdbcTemplate(data), new ObjectMapper());
        service = service(true);
    }

    private NotificationService service(boolean pushEnabled) {
        PushPolicyProperties push = new PushPolicyProperties();
        push.setEnabled(pushEnabled);
        return new NotificationService(repository, new ImportantEmailPolicyProperties(), new SmsPolicyProperties(), push);
    }

    private void phone(UUID identity, String app, boolean active) {
        String token = UUID.randomUUID().toString();
        jdbc.update("""
            INSERT INTO notification_schema.push_device_registration(id, recipient_identity_id, platform, device_token, token_hash, app, active)
            VALUES (gen_random_uuid(), ?, 'ANDROID', ?, ?, ?, ?)
            """, identity, token, (token + token).replace("-", "").substring(0, 64), app, active);
    }

    private CreateNotificationRequest notice(String key, String role, NotificationChannel channel, String targetType) {
        return new CreateNotificationRequest(key, "order-service", "CHEF_ACCEPTED_ORDER", me, role, channel, null, null,
            "Chef accepted your order", "Your order is accepted and will be prepared soon.", targetType, order, Map.of(), 4);
    }

    private int pushes() {
        return jdbc.queryForObject("SELECT count(*) FROM notification_schema.notification_request WHERE channel = 'PUSH'", Integer.class);
    }

    private int notices() {
        return jdbc.queryForObject("SELECT count(*) FROM notification_schema.in_app_notification", Integer.class);
    }

    @Test
    void aNoticeForSomeoneWithAPhoneIsQueuedOnceWithTheSameWords() {
        phone(me, "customer", true);
        phone(me, "customer", true); // two phones: still one push request, the worker sends it to both
        service.create(notice("order-1-accepted", "CUSTOMER", null, "ORDER"));
        service.create(notice("order-1-accepted", "CUSTOMER", null, "ORDER"));

        assertThat(notices()).isEqualTo(1);
        assertThat(pushes()).isEqualTo(1);
        assertThat(jdbc.queryForMap("SELECT request_key, status, title, body, target_type, target_id, priority, attempt_count "
            + "FROM notification_schema.notification_request WHERE channel = 'PUSH'"))
            .containsEntry("request_key", "order-1-accepted-push").containsEntry("status", "PENDING")
            .containsEntry("title", "Chef accepted your order").containsEntry("body", "Your order is accepted and will be prepared soon.")
            .containsEntry("target_type", "ORDER").containsEntry("target_id", order).containsEntry("priority", 4).containsEntry("attempt_count", 0);
        // The delivery worker picks it up.
        assertThat(new NotificationDeliveryRepository(jdbc).claim("PUSH", 10, 8, 5)).singleElement()
            .satisfies(item -> assertThat(item.recipientRole()).isEqualTo("CUSTOMER"));
    }

    @Test
    void oldNewsIsNotSentUnlessStaffAskForIt() {
        phone(me, "customer", true);
        service.create(notice("two-days-old", "CUSTOMER", null, "ORDER"));
        jdbc.update("UPDATE notification_schema.notification_request SET created_at = now() - INTERVAL '2 days' WHERE channel = 'PUSH'");
        var delivery = new NotificationDeliveryRepository(jdbc);
        assertThat(delivery.claim("PUSH", 10, 8, 5)).isEmpty();
        jdbc.update("UPDATE notification_schema.notification_request SET next_attempt_at = now() WHERE channel = 'PUSH'"); // the recovery screen's retry
        assertThat(delivery.claim("PUSH", 10, 8, 5)).hasSize(1);
    }

    @Test
    void nothingIsQueuedWithoutACustomerAppPhone() {
        service.create(notice("no-phone", "CUSTOMER", null, "ORDER"));
        phone(me, "rider", true);
        phone(me, "customer", false);
        phone(UUID.randomUUID(), "customer", true);
        service.create(notice("rider-or-signed-out-phone", "CUSTOMER", null, "ORDER"));
        assertThat(notices()).isEqualTo(2);
        assertThat(pushes()).isZero();
    }

    @Test
    void aPersonWhoTurnedPushOffGetsOnlyTheNotice() {
        phone(me, "customer", true);
        var delivery = new NotificationDeliveryRepository(jdbc);
        delivery.setPreference(me, "PUSH", false);
        service.create(notice("push-off", "CUSTOMER", null, "ORDER"));
        assertThat(pushes()).isZero();
        delivery.setPreference(me, "PUSH", true);
        service.create(notice("push-on", "CUSTOMER", null, "ORDER"));
        assertThat(pushes()).isEqualTo(1);
    }

    @Test
    void theSwitchRiderNoticesTeamAlertsAndOtherChannelsQueueNoCopy() {
        phone(me, "customer", true);
        service(false).create(notice("switched-off", "CUSTOMER", null, "ORDER"));
        service.create(notice("rider-notice", "RIDER", null, "ORDER"));
        service.create(notice("team-alert", "ADMIN", null, "TEAM_ALERT"));
        service.create(notice("an-email", "CUSTOMER", NotificationChannel.EMAIL, "ORDER"));
        assertThat(pushes()).isZero();
        // Turning the switch on later does not send notices the person has already had.
        service.create(notice("switched-off", "CUSTOMER", null, "ORDER"));
        assertThat(pushes()).isZero();
    }

    @Test
    void oneAuthEventToBothInboxesAndAsItsOwnPushRingsOnce() {
        phone(me, "customer", true);
        String event = "account-deletion:" + UUID.randomUUID() + ":requested:";
        service.create(notice(event + "IN_APP:CUSTOMER", "CUSTOMER", NotificationChannel.IN_APP, "ACCOUNT_DELETION"));
        service.create(notice(event + "IN_APP:CHEF", "CHEF", NotificationChannel.IN_APP, "ACCOUNT_DELETION"));
        service.create(notice(event + "PUSH", "CUSTOMER", NotificationChannel.PUSH, "ACCOUNT_DELETION"));
        assertThat(notices()).isEqualTo(2);
        assertThat(pushes()).isEqualTo(1);
    }

    @Test
    void noticesThatArriveTogetherNeitherFailNorDouble() {
        phone(me, "customer", true);
        String event = "account-change:" + UUID.randomUUID() + ":IN_APP:";
        IntStream.range(0, 2).parallel().forEach(i ->
            service.create(notice(event + (i == 0 ? "CUSTOMER" : "CHEF"), i == 0 ? "CUSTOMER" : "CHEF", NotificationChannel.IN_APP, "ACCOUNT")));
        assertThat(notices()).isEqualTo(2);
        assertThat(pushes()).isEqualTo(1);
    }
}
