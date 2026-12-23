package in.craves.advanced.bulkorders;

import in.craves.advanced.bulkorders.BulkOrderDtos.BulkOrderView;
import in.craves.advanced.platform.module.ModuleRuntime;
import in.craves.advanced.platform.security.InternalSecret;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;
import org.springframework.core.env.Environment;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * M24: order-service reads an accepted quote here and reports the order it made from it, so the prices never come from the app. The
 * shared internal secret authenticates the caller and {@code personId} must own the request. Answers like the module while it is off.
 */
@RestController
@RequestMapping("/internal/v1/bulk-orders/{bulkOrderId}")
public class BulkOrdersInternalController {
    public record InternalBulkOrderPlaced(@NotNull UUID personId, @NotNull UUID orderId) { }

    private final BulkOrderService service;
    private final ModuleRuntime runtime;
    private final Environment environment;

    public BulkOrdersInternalController(BulkOrderService service, ModuleRuntime runtime, Environment environment) {
        this.service = service;
        this.runtime = runtime;
        this.environment = environment;
    }

    @GetMapping("/order-terms")
    public ResponseEntity<BulkOrderView> bulkOrderTerms(@RequestHeader(value = InternalSecret.HEADER, required = false) String secret,
                                                        @PathVariable UUID bulkOrderId, @RequestParam UUID personId) {
        ready(secret);
        return reply(service.orderTerms(personId, bulkOrderId));
    }

    @PostMapping("/ordered")
    public ResponseEntity<BulkOrderView> bulkOrderPlaced(@RequestHeader(value = InternalSecret.HEADER, required = false) String secret,
                                                         @PathVariable UUID bulkOrderId, @Valid @RequestBody InternalBulkOrderPlaced request) {
        ready(secret);
        return reply(service.ordered(request.personId(), bulkOrderId, request.orderId()));
    }

    private void ready(String secret) {
        InternalSecret.require(environment, secret);
        runtime.ensureReady(runtime.moduleFor("/api/v1/advanced/bulk-orders").orElseThrow());
    }

    private static <T> ResponseEntity<T> reply(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
