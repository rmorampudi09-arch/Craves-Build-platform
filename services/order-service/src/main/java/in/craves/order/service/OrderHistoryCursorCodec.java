package in.craves.order.service;

import in.craves.order.domain.OrderHistoryCursor;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;

public final class OrderHistoryCursorCodec {
    // Instant.parse accepts years far outside what Timestamp and PostgreSQL can hold;
    // a tampered cursor must fail as a bad request, not a 500.
    private static final Instant MIN_CURSOR_TIME = Instant.parse("2000-01-01T00:00:00Z");
    private static final Instant MAX_CURSOR_TIME = Instant.parse("2200-01-01T00:00:00Z");
    private OrderHistoryCursorCodec() {
    }

    public static String encode(OrderHistoryCursor cursor) {
        String raw = cursor.createdAt() + "|" + cursor.id();
        return Base64.getUrlEncoder()
            .withoutPadding()
            .encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    public static OrderHistoryCursor decode(String encoded) {
        try {
            String raw = new String(
                Base64.getUrlDecoder().decode(encoded),
                StandardCharsets.UTF_8
            );
            int separator = raw.lastIndexOf('|');
            if (separator <= 0 || separator == raw.length() - 1) {
                throw new IllegalArgumentException("Cursor format is invalid");
            }
            Instant createdAt = boundedTime(raw.substring(0, separator));
            UUID id = UUID.fromString(raw.substring(separator + 1));
            return new OrderHistoryCursor(createdAt, id);
        } catch (RuntimeException ex) {
            throw new IllegalArgumentException("Cursor is invalid", ex);
        }
    }

    private static Instant boundedTime(String value) {
        Instant parsed = Instant.parse(value);
        if (parsed.isBefore(MIN_CURSOR_TIME) || !parsed.isBefore(MAX_CURSOR_TIME)) {
            throw new IllegalArgumentException("cursor time out of range");
        }
        return parsed;
    }
}
