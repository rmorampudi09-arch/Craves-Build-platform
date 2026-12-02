package in.craves.order.service;

import in.craves.order.security.CravesPrincipal;
import in.craves.order.service.CatalogClient.CatalogKitchen;
import in.craves.order.service.CatalogClient.CatalogMenuItem;
import in.craves.order.service.CustomerAddressClient.CustomerAddress;
import in.craves.order.web.ApiDtos.CartItemResponse;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * What cart validation and checkout need from Catalog and the address service, fetched BEFORE their transaction: no pooled connection
 * and no cart row lock is held while those services answer. The short transaction then locks the cart, checks it is still the cart
 * that was read here (same lines and quantities) and prices from these answers. An answer is the value or the failure the call gave;
 * a failure is thrown again where the transaction would have made that call, so every refusal and its order stay as they were.
 * Bound to the thread by {@link CheckoutPrefetchAspect}; without it (a direct call) the callers ask the services themselves, as before.
 */
public final class CheckoutPrefetch {
    private static final ThreadLocal<CheckoutPrefetch> CURRENT = new ThreadLocal<>();

    /** The locked cart is not the cart that was prefetched: the aspect prefetches once more, then answers CART_CHANGED. */
    static final class CartChanged extends RuntimeException {
        CartChanged() {
            super("Cart changed since its prefetch", null, false, false);
        }
    }

    private record Line(UUID id, UUID menuItemId, int quantity) { }

    private record Answer<T>(T value, RuntimeException failure) {
        static <T> Answer<T> of(Supplier<T> call) {
            try {
                return new Answer<>(call.get(), null);
            } catch (RuntimeException e) {
                return new Answer<>(null, e);
            }
        }

        T get() {
            if (failure != null) throw failure;
            return value;
        }
    }

    private final List<Line> lines = new ArrayList<>();
    private final Map<UUID, Answer<CatalogMenuItem>> items = new HashMap<>();
    private final Map<UUID, Answer<CatalogKitchen>> kitchens = new HashMap<>();
    private UUID customer;
    private UUID addressId;
    private Answer<CustomerAddress> address;

    private CheckoutPrefetch() { }

    /** The prefetch of the checkout or cart validation running on this thread, or null. */
    public static CheckoutPrefetch current() {
        return CURRENT.get();
    }

    static void bind(CheckoutPrefetch prefetch) {
        CURRENT.set(prefetch);
    }

    static void clear() {
        CURRENT.remove();
    }

    /**
     * Makes the calls in the order the transaction used to make them and stops at the first failure, as it did. Reads the cart
     * without a lock and without a transaction. addressId is null for a cart validation.
     */
    static CheckoutPrefetch load(JdbcTemplate jdbc, CatalogClient catalog, CustomerAddressClient addresses, CravesPrincipal principal, UUID addressId) {
        CheckoutPrefetch prefetch = new CheckoutPrefetch();
        // Not a customer: the caller refuses before it asks anything.
        if (principal == null || principal.identityId() == null || !principal.hasRole("CUSTOMER")) return prefetch;
        UUID customer = principal.identityId();
        if (addressId != null) {
            prefetch.customer = customer;
            prefetch.addressId = addressId;
            prefetch.address = Answer.of(() -> addresses.getActiveOwnedAddress(customer, addressId));
            if (prefetch.address.failure() != null) return prefetch;
        }
        Set<UUID> cartKitchens = new LinkedHashSet<>();
        jdbc.query("SELECT ci.id, ci.menu_item_id, ci.kitchen_id, ci.quantity FROM order_schema.cart c JOIN order_schema.cart_item ci ON ci.cart_id = c.id "
            + "WHERE c.customer_identity_id = ? ORDER BY ci.created_at ASC, ci.id ASC", rs -> {
            prefetch.lines.add(new Line(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getInt(4)));
            cartKitchens.add(rs.getObject(3, UUID.class));
        }, customer);
        for (Line line : prefetch.lines) {
            Answer<CatalogMenuItem> item = prefetch.items.get(line.menuItemId());
            if (item == null) prefetch.items.put(line.menuItemId(), item = Answer.of(() -> catalog.getActiveMenuItem(line.menuItemId())));
            if (item.failure() != null) return prefetch;
            UUID kitchenId = item.value().kitchenId();
            Answer<CatalogKitchen> kitchen = prefetch.kitchens.get(kitchenId);
            if (kitchen == null) prefetch.kitchens.put(kitchenId, kitchen = Answer.of(() -> catalog.getKitchen(kitchenId)));
            if (kitchen.failure() != null) return prefetch;
        }
        // The launch policy checks the kitchens the cart rows name; normally the same kitchens as above.
        for (UUID kitchenId : cartKitchens) {
            if (kitchenId != null && !prefetch.kitchens.containsKey(kitchenId)) prefetch.kitchens.put(kitchenId, Answer.of(() -> catalog.getKitchen(kitchenId)));
        }
        return prefetch;
    }

    /** The cart's dishes and their total quantities, as read before the transaction. */
    public java.util.Map<UUID, Integer> dishes() {
        java.util.Map<UUID, Integer> dishes = new java.util.LinkedHashMap<>();
        lines.forEach(line -> dishes.merge(line.menuItemId(), line.quantity(), Integer::sum));
        return dishes;
    }

    /** Inside the transaction, with the cart row locked: the cart must be the one that was prefetched. */
    void requireSameCart(List<CartItemResponse> locked) {
        Comparator<Line> byId = Comparator.comparing(Line::id);
        List<Line> now = locked.stream().map(item -> new Line(item.id(), item.menuItemId(), item.quantity())).sorted(byId).toList();
        if (!now.equals(lines.stream().sorted(byId).toList())) throw new CartChanged();
    }

    CatalogMenuItem menuItem(UUID id) {
        Answer<CatalogMenuItem> answer = items.get(id);
        if (answer == null) throw new CartChanged();
        return answer.get();
    }

    /** otherwise: what to do for a kitchen that was not prefetched. */
    public CatalogKitchen kitchen(UUID id, Supplier<CatalogKitchen> otherwise) {
        Answer<CatalogKitchen> answer = kitchens.get(id);
        return answer == null ? otherwise.get() : answer.get();
    }

    /** otherwise: what to do for an address that was not prefetched. */
    public CustomerAddress address(UUID customer, UUID id, Supplier<CustomerAddress> otherwise) {
        return address != null && customer != null && customer.equals(this.customer) && id != null && id.equals(addressId) ? address.get() : otherwise.get();
    }
}
