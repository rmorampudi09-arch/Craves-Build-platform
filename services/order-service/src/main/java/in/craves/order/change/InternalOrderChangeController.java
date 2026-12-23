package in.craves.order.change;

import in.craves.order.change.OrderChangeDtos.OrderChangeRequest;
import in.craves.order.change.OrderChangeDtos.OrderChangeResult;
import in.craves.order.change.OrderChangeDtos.OrderNoticeRequest;
import in.craves.order.change.OrderChangeDtos.PartyNoticeRequest;
import jakarta.validation.Valid;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** For advanced-features-service only, with the secret the two services already share; without a secret nothing is let in. */
@RestController
@RequestMapping("/internal/v1/orders/{orderId}")
public class InternalOrderChangeController {
    private final OrderChangeService changes;
    private final OrderNoticeService notices;
    private final byte[] secret;

    public InternalOrderChangeController(
        OrderChangeService changes,
        OrderNoticeService notices,
        @Value("${CRAVES_ADVANCED_INTERNAL_SECRET:}") String secret
    ) {
        this.changes = changes;
        this.notices = notices;
        this.secret = secret.getBytes(StandardCharsets.UTF_8);
    }

    /** Applies an agreed change or a dispute's refund; safe to send again. */
    @PostMapping("/changes")
    public ResponseEntity<OrderChangeResult> apply(
        @RequestHeader(value = "X-Craves-Internal-Secret", required = false) String given,
        @PathVariable UUID orderId,
        @Valid @RequestBody OrderChangeRequest request
    ) {
        requireSecret(given);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(changes.apply(orderId, request));
    }

    /** Tells the order's customer or chef that a change or a dispute needs them; safe to send again. */
    @PostMapping("/notices")
    public ResponseEntity<Void> notice(
        @RequestHeader(value = "X-Craves-Internal-Secret", required = false) String given,
        @PathVariable UUID orderId,
        @Valid @RequestBody OrderNoticeRequest request
    ) {
        requireSecret(given);
        notices.send(orderId, request);
        return ResponseEntity.accepted().build();
    }

    /** orderId: the party request, which has no order until it is paid. */
    @PostMapping("/party-notices")
    public ResponseEntity<Void> partyNotice(
        @RequestHeader(value = "X-Craves-Internal-Secret", required = false) String given,
        @PathVariable UUID orderId,
        @Valid @RequestBody PartyNoticeRequest request
    ) {
        requireSecret(given);
        notices.sendParty(orderId, request);
        return ResponseEntity.accepted().build();
    }

    private void requireSecret(String given) {
        if (secret.length == 0 || given == null || !MessageDigest.isEqual(secret, given.getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
    }
}
