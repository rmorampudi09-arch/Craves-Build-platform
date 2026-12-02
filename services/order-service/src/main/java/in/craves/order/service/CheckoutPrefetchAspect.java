package in.craves.order.service;

import in.craves.order.security.CravesPrincipal;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import in.craves.order.web.CheckoutOperationDtos;
import java.util.UUID;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Outermost step of checkout and cart validation, before any checkout aspect (30-55) or {@code @Transactional} opens the transaction:
 * asks Catalog and the address service with no connection held ({@link CheckoutPrefetch}), then lets the short transaction run. If
 * the cart changed in between, everything rolled back, so it prefetches once more; a second change answers CART_CHANGED.
 */
@Aspect
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class CheckoutPrefetchAspect {
    private final JdbcTemplate jdbc;
    private final CatalogClient catalog;
    private final CustomerAddressClient addresses;

    private final org.springframework.beans.factory.ObjectProvider<CheckoutPrecheck> prechecks;

    public CheckoutPrefetchAspect(JdbcTemplate jdbc, CatalogClient catalog, CustomerAddressClient addresses,
                                  org.springframework.beans.factory.ObjectProvider<CheckoutPrecheck> prechecks) {
        this.jdbc = jdbc;
        this.catalog = catalog;
        this.addresses = addresses;
        this.prechecks = prechecks;
    }

    @Around("execution(* in.craves.order.service.OrderService.checkout(..)) || execution(* in.craves.order.service.OrderService.validateCart(..)) "
        + "|| execution(* in.craves.order.service.OrderService.updateCartItem(..)) || execution(* in.craves.order.service.CheckoutOperationService.execute(..))")
    public Object prefetched(ProceedingJoinPoint call) throws Throwable {
        // Already prefetched by an outer call (a checkout operation), or the caller holds a transaction: nothing to gain, run as before.
        if (CheckoutPrefetch.current() != null || TransactionSynchronizationManager.isActualTransactionActive()) return call.proceed();
        CravesPrincipal principal = null;
        UUID addressId = null;
        // True for a checkout (not a cart validation) whose request chose no menu options.
        boolean checkoutWithoutOptions = false;
        for (Object argument : call.getArgs()) {
            if (argument instanceof CravesPrincipal actor) principal = actor;
            if (argument instanceof CheckoutRequest request) {
                addressId = request.deliveryAddressId();
                checkoutWithoutOptions = request.menuOptions() == null || request.menuOptions().isNull();
            }
            if (argument instanceof CheckoutOperationDtos.Request request) {
                addressId = request.deliveryAddressId();
                checkoutWithoutOptions = request.menuOptions() == null || request.menuOptions().isNull();
            }
        }
        try {
            for (int attempt = 0; ; attempt++) {
                CheckoutPrefetch prefetch = CheckoutPrefetch.load(jdbc, catalog, addresses, principal, addressId);
                CheckoutPrefetch.bind(prefetch);
                // Here no transaction is open and no checkout gate is held, so a slow answer delays only this request.
                if (checkoutWithoutOptions && !prefetch.dishes().isEmpty()) {
                    prechecks.orderedStream().forEach(precheck -> precheck.beforeCheckoutWithoutOptions(prefetch.dishes()));
                }
                try {
                    return call.proceed();
                } catch (CheckoutPrefetch.CartChanged changed) {
                    if (attempt == 1) CartSafetyPolicy.changed();
                }
            }
        } finally {
            CheckoutPrefetch.clear();
        }
    }
}
