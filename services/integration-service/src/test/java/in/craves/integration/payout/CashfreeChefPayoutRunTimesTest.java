package in.craves.integration.payout;

import java.time.Instant;
import java.time.LocalTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class CashfreeChefPayoutRunTimesTest {
    static final List<LocalTime> TWICE=List.of(LocalTime.parse("10:00"),LocalTime.parse("18:00"));
    // IST is UTC+5:30: 10:00 IST is 04:30 UTC, 18:00 IST is 12:30 UTC.
    @Test void theLastRunIsTheLatestTimeOfDayThatHasPassedInIndia() {
        assertEquals(Instant.parse("2026-12-08T04:30:00Z"),CashfreeChefPayouts.lastRun(TWICE,Instant.parse("2026-12-08T04:30:00Z")));
        assertEquals(Instant.parse("2026-12-08T04:30:00Z"),CashfreeChefPayouts.lastRun(TWICE,Instant.parse("2026-12-08T12:29:59Z")));
        assertEquals(Instant.parse("2026-12-08T12:30:00Z"),CashfreeChefPayouts.lastRun(TWICE,Instant.parse("2026-12-08T20:00:00Z")));
    }
    @Test void beforeTheFirstRunOfTheDayItIsYesterdaysLastRun() {
        assertEquals(Instant.parse("2026-12-07T12:30:00Z"),CashfreeChefPayouts.lastRun(TWICE,Instant.parse("2026-12-08T04:29:59Z")));
        // 19:00 UTC on the 7th is already 00:30 on the 8th in India.
        assertEquals(Instant.parse("2026-12-07T12:30:00Z"),CashfreeChefPayouts.lastRun(TWICE,Instant.parse("2026-12-07T19:00:00Z")));
    }
    @Test void noRunTimesMeansEveryLook() {
        Instant now=Instant.parse("2026-12-08T07:00:00Z");
        assertEquals(now,CashfreeChefPayouts.lastRun(List.of(),now));
    }
}
