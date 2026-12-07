package in.craves.auth.password;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpServer;
import in.craves.auth.deletion.AccountDeletionProperties;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class AccountChangeNoticesTest {
    @Test
    void sendsOneInAppNoticePerInboxAndAnEmailToTheGivenAddress() throws Exception {
        List<String> received = new CopyOnWriteArrayList<>();
        CountDownLatch all = new CountDownLatch(3);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/v1/notifications", exchange -> {
            received.add(exchange.getRequestHeaders().getFirst("X-Craves-Internal-Key") + " "
                + new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.sendResponseHeaders(202, -1);
            exchange.close();
            all.countDown();
        });
        server.start();
        try {
            UUID id = UUID.randomUUID();
            new AccountChangeNotices(properties("http://127.0.0.1:" + server.getAddress().getPort(), "synthetic-key"))
                .tell(id, List.of("CUSTOMER", "CHEF", "RIDER"), "EMAIL_CHANGED", "Email changed", "Body", "old@example.test");

            assertTrue(all.await(10, TimeUnit.SECONDS));
            assertEquals(3, received.size());
            assertTrue(received.stream().allMatch(notice -> notice.startsWith("synthetic-key ") && notice.contains("\"userId\":\"" + id + "\"")
                && notice.contains("\"eventType\":\"ACCOUNT_EMAIL_CHANGED\"")));
            assertEquals(2, received.stream().filter(notice -> notice.contains("\"channel\":\"IN_APP\"")).count());
            assertEquals(1, received.stream().filter(notice -> notice.contains("\"channel\":\"EMAIL\"") && notice.contains("\"address\":\"old@example.test\"")).count());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void neverThrowsWhenNotificationIsNotConfiguredOrUnreachable() {
        assertDoesNotThrow(() -> new AccountChangeNotices(new AccountDeletionProperties())
            .tell(UUID.randomUUID(), List.of("CUSTOMER"), "PASSWORD_ADDED", "Title", "Body", null));
        assertDoesNotThrow(() -> new AccountChangeNotices(properties("http://127.0.0.1:1", "synthetic-key"))
            .tell(UUID.randomUUID(), List.of("CUSTOMER"), "PASSWORD_ADDED", "Title", "Body", null));
    }

    private static AccountDeletionProperties properties(String baseUrl, String credential) {
        AccountDeletionProperties.Service notification = new AccountDeletionProperties.Service();
        notification.setBaseUrl(baseUrl);
        notification.setCredential(credential);
        AccountDeletionProperties properties = new AccountDeletionProperties();
        properties.setServices(Map.of("notification", notification));
        return properties;
    }
}
