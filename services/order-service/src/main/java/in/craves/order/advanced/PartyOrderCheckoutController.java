package in.craves.order.advanced;

import in.craves.order.exception.OrderApiException;
import in.craves.order.security.CravesPrincipal;
import in.craves.order.web.ApiDtos.CheckoutResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** M24: the customer places the order for a party quote they accepted. Repeating the call returns the same checkout. */
@RestController
@RequestMapping("/api/v1/checkout/party-orders")
public class PartyOrderCheckoutController {
    /** The app says only where to deliver and, if it wants, a taste note; dishes, prices and time come from the quote. */
    public record PartyOrderRequest(@NotNull UUID deliveryAddressId, @Size(max = 2000) String chefNote) { }

    private final ObjectProvider<PartyOrderCheckout> services;

    public PartyOrderCheckoutController(ObjectProvider<PartyOrderCheckout> services) {
        this.services = services;
    }

    @PostMapping("/{bulkOrderId}")
    public CheckoutResponse placePartyOrder(@AuthenticationPrincipal CravesPrincipal customer, @PathVariable UUID bulkOrderId,
                                            @Valid @RequestBody PartyOrderRequest request) {
        var service = services.getIfAvailable();
        if (service == null) throw OrderApiException.conflict("PARTY_ORDERS_NOT_ENABLED", "Party orders are not enabled");
        return service.place(customer, bulkOrderId, request.deliveryAddressId(), request.chefNote());
    }
}
