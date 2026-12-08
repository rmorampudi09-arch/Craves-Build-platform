package in.craves.integration.ocr;

import in.craves.integration.security.CravesPrincipal;
import java.io.IOException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

/**
 * POST /api/v1/ocr/read (multipart: kind = CHEF_DOCUMENT, RIDER_DOCUMENT or MENU; photo = one JPEG or PNG, at most 5 MB).
 * Any signed-in person; nothing is saved. 401 no session, 400 OCR_KIND_UNKNOWN, 422 OCR_PHOTO_INVALID,
 * 429 OCR_DAILY_LIMIT, 503 OCR_UNAVAILABLE. Off unless CRAVES_OCR_ENABLED.
 */
@RestController
@RequestMapping("/api/v1/ocr")
@ConditionalOnProperty(name = "craves.ocr.enabled", havingValue = "true")
public class OcrController {
    private final OcrService service;
    public OcrController(OcrService service) {this.service = service;}

    @PostMapping(path = "/read", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<OcrService.Result> read(@AuthenticationPrincipal CravesPrincipal principal, @RequestParam("kind") String kind,
                                                  @RequestPart("photo") MultipartFile photo) {
        if (principal == null || principal.identityId() == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "AUTHENTICATION_REQUIRED");
        if (photo == null || photo.getSize() > OcrService.MAX_BYTES) throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "OCR_PHOTO_INVALID");
        byte[] bytes;
        try {bytes = photo.getBytes();} catch (IOException unreadable) {throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "OCR_PHOTO_INVALID");}
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.read(principal.identityId(), kind, photo.getContentType(), bytes));
    }
}
