package in.craves.order.schedule;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import in.craves.order.exception.OrderApiException;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ScheduledOrderCursorCodecTest {
    @Test
    void roundTripsCursor() {
        ScheduledOrderCursor cursor = new ScheduledOrderCursor(
            Instant.parse("2026-09-11T12:30:00Z"),
            UUID.fromString("11111111-2222-3333-4444-555555555555"),
            UUID.fromString("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
        );
        assertThat(ScheduledOrderCursorCodec.decode(ScheduledOrderCursorCodec.encode(cursor)))
            .isEqualTo(cursor);
    }

    @Test
    void blankMeansFirstPageAndMalformedFailsClosed() {
        assertThat(ScheduledOrderCursorCodec.decode(null)).isNull();
        assertThat(ScheduledOrderCursorCodec.decode(" ")).isNull();
        assertThatThrownBy(() -> ScheduledOrderCursorCodec.decode("broken"))
            .isInstanceOf(OrderApiException.class);
    }

    @Test
    void outOfRangeYearFailsAsBadRequest() {
        String raw = "+300000000-01-01T00:00:00Z|11111111-2222-3333-4444-555555555555|aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
        assertThatThrownBy(() -> ScheduledOrderCursorCodec.decode(java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(java.nio.charset.StandardCharsets.UTF_8))))
            .isInstanceOf(OrderApiException.class);
    }
}
