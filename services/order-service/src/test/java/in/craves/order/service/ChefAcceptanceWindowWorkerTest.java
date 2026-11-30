package in.craves.order.service;

import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import in.craves.order.config.ChefAcceptanceWindowProperties;
import in.craves.order.service.ChefAcceptanceWorkRepository.LastChanceCandidate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ChefAcceptanceWindowWorkerTest {
    private final UUID firstOrder = UUID.randomUUID();
    private final UUID secondOrder = UUID.randomUUID();
    private final UUID firstChef = UUID.randomUUID();
    private final UUID secondChef = UUID.randomUUID();
    private ChefAcceptanceWindowProperties properties;
    private ChefAcceptanceWorkRepository work;
    private ChefAcceptanceResolutionService resolution;
    private CatalogClient catalog;
    private ChefAcceptanceWindowWorker worker;

    @BeforeEach
    void setup() {
        properties = new ChefAcceptanceWindowProperties();
        properties.setWorkerEnabled(true);
        work = mock(ChefAcceptanceWorkRepository.class);
        resolution = mock(ChefAcceptanceResolutionService.class);
        catalog = mock(CatalogClient.class);
        worker = new ChefAcceptanceWindowWorker(properties, work, mock(ChefAutoAcceptService.class), resolution, catalog);
        when(work.findLastChanceCandidates(anyInt())).thenReturn(List.of(
            new LastChanceCandidate(firstOrder, firstChef), new LastChanceCandidate(secondOrder, secondChef)));
    }

    @Test
    void lastChanceNoticesUseTheChefOnTheOrderRow() {
        worker.process();

        verify(resolution).recordLastChance(firstOrder, firstChef);
        verify(resolution).recordLastChance(secondOrder, secondChef);
        verifyNoInteractions(catalog);
    }

    @Test
    void oneFailingOrderDoesNotStopTheOthers() {
        when(resolution.recordLastChance(firstOrder, firstChef)).thenThrow(new IllegalStateException("boom"));

        worker.process();

        verify(resolution).recordLastChance(secondOrder, secondChef);
    }

    @Test
    void nothingRunsWhenTheWorkerIsOff() {
        properties.setWorkerEnabled(false);

        worker.process();

        verifyNoInteractions(work, resolution, catalog);
    }
}
