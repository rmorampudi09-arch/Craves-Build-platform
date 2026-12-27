package in.craves.userchef.fssaidesk;

import in.craves.userchef.exception.ApiException;
import in.craves.userchef.security.CurrentUser;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** The FSSAI desk. Every route answers 404 until CRAVES_FSSAI_DESK_ENABLED=true. */
@RestController
@RequestMapping("/api/v1/fssai-desk/chefs")
public class FssaiDeskController {
    public record CompleteRequest(String fssaiNumber) {}
    public record ReadyRequest(boolean ready) {}

    private final FssaiDeskService service;
    private final boolean enabled;

    public FssaiDeskController(FssaiDeskService service, @Value("${CRAVES_FSSAI_DESK_ENABLED:false}") boolean enabled) {
        this.service = service;
        this.enabled = enabled;
    }

    @GetMapping
    public ResponseEntity<List<FssaiDeskService.Chef>> chefs(@AuthenticationPrincipal CurrentUser user) {
        requireEnabled();
        return answer(service.chefs(user));
    }

    @GetMapping("/{identityId}")
    public ResponseEntity<FssaiDeskService.ChefDetails> chef(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID identityId) {
        requireEnabled();
        return answer(service.chef(user, identityId));
    }

    @GetMapping("/{identityId}/documents/{documentId}")
    public ResponseEntity<byte[]> document(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID identityId, @PathVariable UUID documentId) {
        requireEnabled();
        return file(service.document(user, identityId, documentId));
    }

    @GetMapping("/{identityId}/folder")
    public ResponseEntity<byte[]> folder(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID identityId) {
        requireEnabled();
        return file(service.folder(user, identityId));
    }

    @PostMapping(value = "/{identityId}/certificate", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<FssaiDeskService.ChefDetails> certificate(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID identityId,
        @RequestPart("file") MultipartFile file) {
        requireEnabled();
        return answer(service.uploadCertificate(user, identityId, file));
    }

    @PostMapping("/{identityId}/complete")
    public ResponseEntity<FssaiDeskService.ChefDetails> complete(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID identityId,
        @RequestBody CompleteRequest request) {
        requireEnabled();
        return answer(service.complete(user, identityId, request.fssaiNumber()));
    }

    @PostMapping("/{identityId}/ready")
    public ResponseEntity<ReadyRequest> ready(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID identityId, @RequestBody ReadyRequest request) {
        requireEnabled();
        return answer(new ReadyRequest(service.ready(user, identityId, request.ready())));
    }

    private void requireEnabled() {
        if (!enabled) throw ApiException.notFound("NOT_FOUND", "Not found");
    }

    private static <T> ResponseEntity<T> answer(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    private static ResponseEntity<byte[]> file(FssaiDeskService.Download download) {
        MediaType type;
        try {
            type = download.contentType() == null ? MediaType.APPLICATION_OCTET_STREAM : MediaType.parseMediaType(download.contentType());
        } catch (IllegalArgumentException unknown) {
            type = MediaType.APPLICATION_OCTET_STREAM;
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(type)
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(download.fileName(), StandardCharsets.UTF_8).build().toString())
            .header("X-Content-Type-Options", "nosniff")
            .body(download.bytes());
    }
}
