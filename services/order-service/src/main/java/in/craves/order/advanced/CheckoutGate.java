package in.craves.order.advanced;

import in.craves.order.security.CravesPrincipal;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * The slot an advanced checkout aspect holds while its remote calls keep a pooled connection: one checkout at a time per replica,
 * and one attempt at a time per customer, so a customer looping attempts cannot queue on the slot and starve everyone else.
 */
final class CheckoutGate {
    private final Semaphore oneAtATime = new Semaphore(1);
    private final Set<UUID> attempting = ConcurrentHashMap.newKeySet();

    /** False means busy: this customer already has an attempt here, or the slot stayed taken for 2 seconds. True must be paired with leave(). */
    boolean enter(Object principal) throws InterruptedException {
        UUID customer = customer(principal);
        if (customer != null && !attempting.add(customer)) return false;
        try {
            if (oneAtATime.tryAcquire(2, TimeUnit.SECONDS)) return true;
        } catch (InterruptedException interrupted) {
            // Without this the customer would stay marked as attempting on this replica until restart.
            if (customer != null) attempting.remove(customer);
            throw interrupted;
        }
        if (customer != null) attempting.remove(customer);
        return false;
    }

    void leave(Object principal) {
        oneAtATime.release();
        UUID customer = customer(principal);
        if (customer != null) attempting.remove(customer);
    }

    // No principal is refused later by OrderService.checkout itself; it only skips the per-customer check.
    private static UUID customer(Object principal) {
        return principal instanceof CravesPrincipal actor ? actor.identityId() : null;
    }
}
