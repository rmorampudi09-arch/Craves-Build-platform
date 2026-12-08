package in.craves.auth.password;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.auth.deletion.AccountDeletionProperties;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Tells the person when the way into their account changes (a password was added, the email was replaced), so a
 * change they did not make is noticed. Sent through notification-service with the settings the account deletion
 * notices use (CRAVES_ACCOUNT_DELETION_NOTIFICATION_BASE_URL and _CREDENTIAL). Never throws and never waits: a notice
 * that cannot be sent is logged with the event, the channel and the HTTP status only.
 */
@Component
public class AccountChangeNotices {
    private static final Logger log = LoggerFactory.getLogger(AccountChangeNotices.class);
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final AccountDeletionProperties properties;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
        .followRedirects(HttpClient.Redirect.NEVER).version(HttpClient.Version.HTTP_1_1).build();

    public AccountChangeNotices(AccountDeletionProperties properties) {
        this.properties = properties;
    }

    /** An in-app notice in each of the person's inboxes (customer, chef), and an email to {@code emailOrNull} when given. */
    public void tell(UUID identityId, List<String> roles, String event, String title, String body, String emailOrNull) {
        UUID once = UUID.randomUUID();
        for (String role : List.of("CUSTOMER", "CHEF")) {
            if (roles != null && roles.contains(role)) send(identityId, once, event, "IN_APP", role, null, title, body);
        }
        if (emailOrNull != null && !emailOrNull.isBlank()) send(identityId, once, event, "EMAIL", "CUSTOMER", emailOrNull, title, body);
    }

    private void send(UUID identityId, UUID once, String event, String channel, String role, String address, String title, String body) {
        try {
            AccountDeletionProperties.Service notification = properties.getServices() == null ? null : properties.getServices().get("notification");
            if (notification == null || notification.getBaseUrl() == null || notification.getBaseUrl().isBlank()
                || notification.getCredential() == null || notification.getCredential().isBlank()) {
                log.warn("Account change notice not sent event={} channel={} error=NOT_CONFIGURED", event, channel);
                return;
            }
            // The body of POST /internal/v1/notifications (notification-service CreateNotificationRequest).
            Map<String, Object> notice = new LinkedHashMap<>();
            notice.put("requestKey", "account-change:" + once + ":" + channel + ":" + role);
            notice.put("sourceService", "auth");
            notice.put("eventType", "ACCOUNT_" + event);
            notice.put("userId", identityId);
            notice.put("userRole", role);
            notice.put("channel", channel);
            notice.put("templateCode", "ACCOUNT_" + event + "_" + channel);
            if (address != null) notice.put("address", address);
            notice.put("title", title);
            notice.put("body", body);
            notice.put("targetType", "ACCOUNT");
            notice.put("targetId", identityId);
            HttpRequest post = HttpRequest.newBuilder(URI.create(notification.getBaseUrl()).resolve("/internal/v1/notifications"))
                .timeout(Duration.ofSeconds(10)).header("Content-Type", "application/json")
                .header("X-Craves-Internal-Key", notification.getCredential())
                .POST(HttpRequest.BodyPublishers.ofByteArray(MAPPER.writeValueAsBytes(notice))).build();
            // Not waited for: the person's request must not hang on notification-service.
            http.sendAsync(post, HttpResponse.BodyHandlers.discarding()).whenComplete((response, error) -> {
                // The class only: a message can carry an address.
                if (error != null) log.warn("Account change notice not sent event={} channel={} error={}", event, channel, error.getClass().getSimpleName());
                else if (response.statusCode() / 100 != 2) log.warn("Account change notice refused event={} channel={} status={}", event, channel, response.statusCode());
            });
        } catch (Exception error) {
            log.warn("Account change notice not sent event={} channel={} error={}", event, channel, error.getClass().getSimpleName());
        }
    }
}
