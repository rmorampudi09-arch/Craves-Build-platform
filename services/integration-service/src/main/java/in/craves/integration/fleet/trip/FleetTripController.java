package in.craves.integration.fleet.trip;

import in.craves.integration.fleet.FleetApiException;
import in.craves.integration.fleet.rider.FleetRiderController;
import in.craves.integration.fleet.rider.FleetRiderModels.RiderFix;
import in.craves.integration.fleet.rider.FleetShiftService;
import in.craves.integration.fleet.trip.FleetTripModels.Trip;
import in.craves.integration.fleet.trip.FleetTripService.Tap;
import in.craves.integration.security.CravesPrincipal;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Offers and trips of the rider API (contracts/openapi/rider-v1.yaml). WebSecurityConfiguration requires the RIDER role;
 * off unless CRAVES_FLEET_RIDER_API_ENABLED. Every POST carries an Idempotency-Key. With
 * craves.fleet.trip-shift-credential-enabled (P2-01, off by default) a trip step may come from the phone's native outbox
 * with the shift credential instead of a JWT: WebSecurityConfiguration then lets POST /trips/{tripId}/{action} through and
 * this controller requires the credential (its rider's own trip, FleetShiftService.tripIdentity) or a RIDER JWT.
 */
@RestController
@RequestMapping("/api/v1/rider")
@ConditionalOnProperty(name = {"craves.fleet.enabled", "craves.fleet.rider-api-enabled"}, havingValue = "true")
public class FleetTripController {
    private static final String KEY = "Idempotency-Key";

    private final FleetTripService trips;
    private final FleetShiftService shifts;
    private final boolean credentialSteps;

    public FleetTripController(FleetTripService trips, FleetShiftService shifts,
                               @Value("${craves.fleet.trip-shift-credential-enabled:false}") boolean credentialSteps) {
        this.trips = trips;
        this.shifts = shifts;
        this.credentialSteps = credentialSteps;
    }

    /** 200 Trip; 409 OFFER_TAKEN when another rider got it; 410 OFFER_EXPIRED. */
    @PostMapping("/offers/{offerId}/accept")
    public ResponseEntity<Trip> accept(@AuthenticationPrincipal CravesPrincipal principal, @PathVariable UUID offerId,
                                       @RequestHeader(KEY) String key) {
        return noStore(trips.accept(identity(principal), offerId, key(key)));
    }

    /** Free, no reason needed. */
    @PostMapping("/offers/{offerId}/decline")
    public ResponseEntity<Void> decline(@AuthenticationPrincipal CravesPrincipal principal, @PathVariable UUID offerId,
                                        @RequestHeader(KEY) String key) {
        key(key);
        trips.decline(identity(principal), offerId);
        return ResponseEntity.noContent().build();
    }

    /** The trip in progress, or 204. */
    @GetMapping("/trips/active")
    public ResponseEntity<Trip> active(@AuthenticationPrincipal CravesPrincipal principal) {
        return trips.active(identity(principal)).map(FleetTripController::noStore)
            .orElseGet(() -> ResponseEntity.noContent().header("Cache-Control", "no-store").build());
    }

    /**
     * One trip step: arrived-pickup, food-not-ready, picked-up and arrived-drop take no body, or only {ageMs, fix};
     * ask-craves (app 1.4.4: nobody answers at the door) takes none; delivered takes {method: OTP, otp, capturedOffline?};
     * failed takes {reason, note}. Every body may carry ageMs and fix (app 1.1.0): when and where the rider tapped. 409
     * when the step is out of order, the trip has ended, or Craves decides it at the door (OPS_CHECKING).
     */
    @PostMapping("/trips/{tripId}/{action}")
    public ResponseEntity<Trip> step(@AuthenticationPrincipal CravesPrincipal principal, @PathVariable UUID tripId,
                                     @PathVariable String action, @RequestHeader(KEY) String key,
                                     @RequestHeader(name = FleetShiftService.SHIFT_CREDENTIAL, required = false) String credential,
                                     @RequestBody(required = false) StepBody body) {
        UUID identity = stepIdentity(principal, credential, tripId);
        String idempotencyKey = key(key);
        Tap tap = body == null ? Tap.NONE : new Tap(body.ageMs(), body.fix(), Boolean.TRUE.equals(body.capturedOffline()));
        return noStore(switch (action) {
            case "delivered" -> {
                if (body == null || !"OTP".equals(body.method())) {
                    throw FleetApiException.invalid("Send the customer's OTP.");
                }
                yield trips.deliveredByOtp(identity, tripId, body.otp(), idempotencyKey, tap);
            }
            case "failed" -> trips.failed(identity, tripId, body == null ? null : body.reason(), body == null ? null : body.note(),
                idempotencyKey, tap);
            case "ask-craves" -> trips.askCraves(identity, tripId);
            default -> trips.step(identity, tripId, action, idempotencyKey, tap);
        });
    }

    /**
     * delivered with method PHOTO (multipart), from apps before 1.4.4: a photo delivers nothing now. It asks Craves to decide
     * at the door and answers 409 OPS_CHECKING (FleetTripService.deliveredByPhoto); the photo and the rest are not read.
     */
    @PostMapping(path = "/trips/{tripId}/delivered", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Trip> deliveredByPhoto(@AuthenticationPrincipal CravesPrincipal principal, @PathVariable UUID tripId,
                                                 @RequestHeader(KEY) String key,
                                                 @RequestHeader(name = FleetShiftService.SHIFT_CREDENTIAL, required = false) String credential,
                                                 @RequestParam("method") String method) {
        if (!"PHOTO".equals(method)) {
            throw FleetApiException.invalid("Send method PHOTO with the photo.");
        }
        return noStore(trips.deliveredByPhoto(stepIdentity(principal, credential, tripId), tripId, key(key)));
    }

    /** The shift credential's rider for this trip when credential steps are on and it was sent, else the RIDER JWT's identity. */
    private UUID stepIdentity(CravesPrincipal principal, String credential, UUID tripId) {
        if (credentialSteps && StringUtils.hasText(credential)) {
            return shifts.tripIdentity(credential, tripId);
        }
        return credentialSteps ? FleetRiderController.riderIdentity(principal) : identity(principal);
    }

    /**
     * The JSON bodies of a step (rider-v1): delivered {method, otp, capturedOffline}, failed {reason, note}; any step may add
     * ageMs and fix, when and where the rider tapped (app 1.1.0). capturedOffline: the code was typed without signal and the
     * app told the rider to go, so a refusal alerts ops.
     */
    public record StepBody(String method, String otp, String reason, String note, Long ageMs, RiderFix fix, Boolean capturedOffline) {
        public StepBody(String method, String otp, String reason, String note) {
            this(method, otp, reason, note, null, null, null);
        }
    }

    static UUID identity(CravesPrincipal principal) {
        if (principal == null || principal.identityId() == null) {
            throw new FleetApiException(401, "SIGN_IN_REQUIRED", "Sign in again.");
        }
        return principal.identityId();
    }

    /**
     * rider-{action}-{offerId or tripId}-{riderId}[-{attempt}] from the app; any short printable key is accepted, but the
     * server's own door-check key (FleetTripService.doorCheck), which a rider's step must never take.
     */
    static String key(String key) {
        if (key == null || key.isBlank() || key.length() > 128 || !key.matches("[A-Za-z0-9_.:-]+") || "offline-otp-alert".equals(key)) {
            throw new FleetApiException(400, "IDEMPOTENCY_KEY_REQUIRED", "Update the app and try again.");
        }
        return key;
    }

    static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(body);
    }
}
