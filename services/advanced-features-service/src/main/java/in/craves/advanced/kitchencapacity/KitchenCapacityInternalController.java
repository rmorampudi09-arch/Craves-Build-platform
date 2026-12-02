package in.craves.advanced.kitchencapacity;

import in.craves.advanced.kitchencapacity.KitchenCapacityDtos.PortionHold;
import in.craves.advanced.platform.module.ModuleRuntime;
import in.craves.advanced.platform.security.InternalSecret;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;
import org.springframework.core.env.Environment;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * M24b: order-service reserves a portion hold for the chef order a checkout made (bind), confirms it once that checkout is paid, and
 * releases it when the checkout is cancelled, rolled back or left unpaid. Those moments have no customer token, so the shared
 * internal secret authenticates the caller and {@code personId} must own the hold. Answers like the module while it is switched off.
 */
@RestController
@RequestMapping("/internal/v1/kitchen-capacity/holds/{holdId}")
public class KitchenCapacityInternalController {
    /** holdMinutes: how long the unpaid checkout may still be paid; the hold lives at least that long. */
    public record InternalHoldBind(@NotNull UUID personId, @NotNull UUID orderId, @NotNull UUID menuItemId, @NotNull @Min(1) Integer maxPortions,
                                   @NotNull @Min(1) @Max(1500) Integer holdMinutes) { }

    public record InternalHoldOrder(@NotNull UUID personId, @NotNull UUID orderId) { }

    private final KitchenCapacityService service;
    private final ModuleRuntime runtime;
    private final Environment environment;

    public KitchenCapacityInternalController(KitchenCapacityService service, ModuleRuntime runtime, Environment environment) {
        this.service = service;
        this.runtime = runtime;
        this.environment = environment;
    }

    @PostMapping("/bind")
    public ResponseEntity<PortionHold> bindCheckoutPortionHold(@RequestHeader(value = InternalSecret.HEADER, required = false) String secret,
                                                               @PathVariable UUID holdId, @Valid @RequestBody InternalHoldBind request) {
        ready(secret);
        return reply(service.bindForCheckout(request.personId(), holdId, request.orderId(), request.menuItemId(), request.maxPortions(), request.holdMinutes()));
    }

    @PostMapping("/confirm")
    public ResponseEntity<PortionHold> confirmPaidPortionHold(@RequestHeader(value = InternalSecret.HEADER, required = false) String secret,
                                                              @PathVariable UUID holdId, @Valid @RequestBody InternalHoldOrder request) {
        ready(secret);
        return reply(service.confirmPaid(request.personId(), holdId, request.orderId()));
    }

    @PostMapping("/release")
    public ResponseEntity<PortionHold> releaseCheckoutPortionHold(@RequestHeader(value = InternalSecret.HEADER, required = false) String secret,
                                                                  @PathVariable UUID holdId, @Valid @RequestBody InternalHoldOrder request) {
        ready(secret);
        return reply(service.releaseForCheckout(request.personId(), holdId, request.orderId()));
    }

    private void ready(String secret) {
        InternalSecret.require(environment, secret);
        runtime.ensureReady(runtime.moduleFor("/api/v1/advanced/kitchen-capacity").orElseThrow());
    }

    private static <T> ResponseEntity<T> reply(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
