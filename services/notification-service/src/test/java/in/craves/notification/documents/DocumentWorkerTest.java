package in.craves.notification.documents;

import static in.craves.notification.documents.DocumentModels.RenderClaim;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** One look renders everything that is waiting, up to its limit, instead of one document a look. */
class DocumentWorkerTest {
    private final DocumentJobRepository jobs=mock(DocumentJobRepository.class);
    private final DocumentEmailRepository emails=mock(DocumentEmailRepository.class);
    private final DocumentWorker worker;

    DocumentWorkerTest() {
        DocumentSettings settings=new DocumentSettings();
        settings.enabled=true; settings.workerEnabled=true;
        worker=new DocumentWorker(settings,mock(DocumentRepository.class),jobs,emails,mock(DocumentPdfRenderer.class),
            mock(DocumentStorage.class),mock(DocumentEmailGateway.class),new ObjectMapper(),new SimpleMeterRegistry());
    }

    @Test void aLookTakesEveryWaitingDocumentAndStopsWhenNoneIsLeft() {
        // A claim with no document cannot be rendered: it is marked for another try, and the look goes on to the next.
        RenderClaim first=new RenderClaim(null,UUID.randomUUID(),1), second=new RenderClaim(null,UUID.randomUUID(),1);
        when(jobs.claim()).thenReturn(Optional.of(first),Optional.of(second),Optional.empty());

        worker.tick();

        verify(jobs,times(3)).claim();
        verify(jobs).failed(first,"DOCUMENT_RENDER_FAILED",false);
        verify(jobs).failed(second,"DOCUMENT_RENDER_FAILED",false);
        verify(emails,never()).claim(); // email is switched off here
    }

    @Test void aLookStopsAtItsLimitSoALongQueueCannotHoldTheWorker() {
        when(jobs.claim()).thenReturn(Optional.of(new RenderClaim(null,UUID.randomUUID(),1)));

        worker.tick();

        verify(jobs,times(DocumentWorker.MAX_RENDERS_PER_TICK)).claim();
        verify(jobs,times(DocumentWorker.MAX_RENDERS_PER_TICK)).failed(any(),anyString(),anyBoolean());
    }
}
