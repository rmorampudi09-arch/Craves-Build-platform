package in.craves.advanced.platform.clients;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.advanced.platform.security.InternalSecret;
import in.craves.advanced.platform.web.ApiProblem;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Tells Order service, once it is certain, what was decided here: apply an agreed change, refund a dispute, notify the other side.
 * Callers add messages inside their own transaction; the timer sends them with the secret both services share. Order service
 * treats a repeated message as the same one, so sending twice is harmless. Without an address nothing is sent and messages wait.
 */
@Component
public class OrderMessages {
    /** What Order service says to the other side; its own texts, by name. */
    public enum Notice {
        ORDER_CHANGE_ASKED, ORDER_CHANGE_SUGGESTED, ORDER_CHANGE_ACCEPTED_BY_CHEF, ORDER_CHANGE_DECLINED_BY_CHEF,
        ORDER_CHANGE_ACCEPTED_BY_CUSTOMER, ORDER_CHANGE_DECLINED_BY_CUSTOMER, ORDER_DISPUTE_OPENED, ORDER_DISPUTE_DECIDED
    }

    /** About a party request, which has no order until it is paid. */
    public enum PartyNotice { PARTY_REQUEST_SENT, PARTY_PRICE_READY, PARTY_REQUEST_DECLINED }

    public enum Change { ORDER_CHANGED, DISPUTE_RESOLVED }

    public record ChangedLine(UUID orderItemId, String kind, String itemName, int quantityBefore, int quantityAfter, String substituteName) { }

    private record Message(UUID id, String kind, UUID orderId, String path, String payload) { }

    private static final Logger log = LoggerFactory.getLogger(OrderMessages.class);
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final String secret;
    private final GatewayHttp http;

    public OrderMessages(JdbcTemplate jdbc, ObjectMapper json, @Value("${CRAVES_ADV_ORDER_INTERNAL_BASE_URL:}") String baseUrl,
                         @Value("${craves.internal.service-secret:}") String secret) {
        this.jdbc = jdbc;
        this.json = json;
        this.secret = secret;
        this.http = baseUrl.isBlank() || secret.isBlank() ? null : new GatewayHttp(json, baseUrl.strip().replaceAll("/+$", ""), "ORDERS_UNAVAILABLE");
    }

    /** amountPaise: for ORDER_CHANGED the food taken off, for DISPUTE_RESOLVED the refund decided. */
    public void change(Change kind, UUID id, UUID orderId, long amountPaise, List<ChangedLine> lines) {
        add(id, kind.name(), orderId, "changes", Map.of("id", id, "kind", kind, "amountPaise", amountPaise, "lines", lines));
    }

    public void notice(Notice notice, UUID id, UUID orderId) {
        add(id, notice.name(), orderId, "notices", Map.of("id", id, "notice", notice));
    }

    /** Every call is a new message: a chef may send a new price for the same request. */
    public void partyNotice(PartyNotice notice, UUID requestId, UUID kitchenId, UUID customer) {
        UUID id = UUID.randomUUID();
        add(id, notice.name(), requestId, "party-notices", Map.of("id", id, "notice", notice, "kitchenId", kitchenId, "customerIdentityId", customer));
    }

    private void add(UUID id, String kind, UUID orderId, String path, Map<String, Object> payload) {
        try {
            jdbc.update("INSERT INTO adv_platform.order_message (id, kind, order_id, path, payload) VALUES (?,?,?,?,CAST(? AS jsonb)) ON CONFLICT DO NOTHING",
                    id, kind, orderId, path, json.writeValueAsString(payload));
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    @Scheduled(fixedDelayString = "PT3S", initialDelayString = "PT20S")
    public void sendDue() {
        if (http == null) return;
        try {
            // An answer is wanted within minutes, so a notice that could not be sent for an hour is only noise.
            jdbc.update("UPDATE adv_platform.order_message SET state = 'DROPPED' WHERE state = 'PENDING' AND path <> 'changes' AND created_at < now() - interval '1 hour'");
            for (int i = 0; i < 50 && sendOne(); i++) { }
        } catch (RuntimeException unavailable) {
            // The platform schema may not be migrated yet or the database is briefly away; the next run retries.
        }
    }

    @Scheduled(fixedDelayString = "PT6H", initialDelayString = "PT10M")
    public void purge() {
        try {
            jdbc.update("DELETE FROM adv_platform.order_message WHERE state IN ('DONE', 'DROPPED') AND created_at < now() - interval '30 days'");
        } catch (RuntimeException unavailable) {
            // As above.
        }
    }

    boolean sendOne() {
        // Taking a message moves its next attempt on, longer each time, so another replica leaves it alone and a crash retries it.
        List<Message> due = jdbc.query("UPDATE adv_platform.order_message SET attempts = attempts + 1, "
                        + "next_attempt_at = now() + LEAST(interval '15 minutes', interval '10 seconds' * power(2, LEAST(attempts, 10))) "
                        + "WHERE (id, kind) = (SELECT id, kind FROM adv_platform.order_message WHERE state = 'PENDING' AND next_attempt_at <= now() "
                        + "ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id, kind, order_id, path, payload::text AS payload",
                (rs, i) -> new Message(rs.getObject("id", UUID.class), rs.getString("kind"), rs.getObject("order_id", UUID.class), rs.getString("path"),
                        rs.getString("payload")));
        if (due.isEmpty()) return false;
        Message message = due.getFirst();
        GatewayHttp.Reply reply;
        try {
            reply = http.call("POST", "/internal/v1/orders/" + message.orderId() + "/" + message.path(), Map.of(InternalSecret.HEADER, secret),
                    json.readTree(message.payload()));
        } catch (ApiProblem | JsonProcessingException notAnswering) {
            jdbc.update("UPDATE adv_platform.order_message SET last_code = 'NOT_ANSWERING' WHERE id = ? AND kind = ?", message.id(), message.kind());
            return true;
        }
        int status = reply.status();
        if (status / 100 == 2) {
            jdbc.update("UPDATE adv_platform.order_message SET state = 'DONE', last_code = NULL WHERE id = ? AND kind = ?", message.id(), message.kind());
            return true;
        }
        String code = reply.body() != null && reply.body().path("code").isTextual() ? reply.body().path("code").asText() : "HTTP_" + status;
        if (code.length() > 80) code = code.substring(0, 80);
        // Order service refused it for good (for example the order was paid with referral money): a person finishes it.
        boolean refused = status == 400 || status == 404 || status == 409 || status == 422;
        jdbc.update("UPDATE adv_platform.order_message SET state = ?, last_code = ? WHERE id = ? AND kind = ?", refused ? "REVIEW" : "PENDING", code,
                message.id(), message.kind());
        if (refused || status == 401 || status == 403) {
            log.warn("CRAVES_ALERT alert=ORDER_MESSAGE_REFUSED kind={} id={} orderId={} status={} code={}", message.kind(), message.id(), message.orderId(),
                    status, code);
        }
        return true;
    }
}
