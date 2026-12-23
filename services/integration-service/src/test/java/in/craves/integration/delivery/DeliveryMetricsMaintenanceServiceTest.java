package in.craves.integration.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import in.craves.integration.config.DeliveryIntelligenceProperties;
import in.craves.integration.delivery.DeliveryMetricsRepository.RollingState;
import in.craves.integration.delivery.DeliveryMetricsRepository.ScoreRow;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class DeliveryMetricsMaintenanceServiceTest {

    /** Production, 16 to 22 Dec 2026: weight 3 at 100, then two more scores of 100, gave 100.00000000000001. */
    @Test
    void aRunOfPerfectScoresNeverStoresAnAverageAboveOneHundred() {
        Instant now = Instant.parse("2026-12-22T20:30:00Z");
        Instant aged = now.minusSeconds(8 * 86_400L);
        DeliveryMetricsRepository repository = mock(DeliveryMetricsRepository.class);
        when(repository.tryMaintenanceLock()).thenReturn(true);
        when(repository.findScoresOlderThan(any())).thenReturn(List.of(
            new ScoreRow(UUID.randomUUID(), "craves_fleet", 100.0, Map.of(), aged),
            new ScoreRow(UUID.randomUUID(), "craves_fleet", 100.0, Map.of(), aged.plusSeconds(60))));
        when(repository.loadRollingState(eq("craves_fleet"), anyDouble()))
            .thenReturn(new RollingState(100.0, 3.0, Map.of()));

        new DeliveryMetricsMaintenanceService(repository, new DeliveryIntelligenceProperties(),
            Clock.fixed(now, ZoneOffset.UTC)).archiveAgedScores();

        ArgumentCaptor<Double> stored = ArgumentCaptor.forClass(Double.class);
        verify(repository).upsertRollingState(eq("craves_fleet"), stored.capture(), anyDouble(), any(), anyLong(), any());
        ArgumentCaptor<Double> archived = ArgumentCaptor.forClass(Double.class);
        verify(repository).upsertDailyArchive(eq("craves_fleet"), any(), anyDouble(), any(), anyLong(), archived.capture());
        assertThat(stored.getValue()).isEqualTo(100.0);
        assertThat(archived.getValue()).isEqualTo(100.0);
    }
}
