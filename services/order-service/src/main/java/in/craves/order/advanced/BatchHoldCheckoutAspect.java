package in.craves.order.advanced;

import in.craves.order.exception.OrderApiException;
import in.craves.order.web.ApiDtos.CheckoutRequest;
import in.craves.order.web.ApiDtos.CheckoutResponse;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * Outermost checkout aspect: the referral and finance aspects join its transaction, so a batch hold that cannot be
 * reserved rolls back the whole checkout. Holds are only bound here; the paid callback hands them to the worker that confirms them. A request with batchHolds while the runtime is off is refused (409), never ignored.
 */
@Aspect
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 30)
public class BatchHoldCheckoutAspect {
    private final ObjectProvider<BatchHoldCheckout> services;
    private final TransactionTemplate tx;
    private final JdbcTemplate db;
    // The bind calls hold a pooled connection (pool of 3): at most one such checkout at a time per replica, one attempt per customer.
    private final CheckoutGate oneAtATime = new CheckoutGate();

    public BatchHoldCheckoutAspect(ObjectProvider<BatchHoldCheckout> services, PlatformTransactionManager manager, JdbcTemplate db) {
        this.services = services;
        this.tx = new TransactionTemplate(manager);
        this.db = db;
    }

    @Around("execution(* in.craves.order.service.OrderService.checkout(..))")
    public Object checkout(ProceedingJoinPoint call) throws Throwable {
        var request = (CheckoutRequest) call.getArgs()[1];
        if (request == null || request.batchHolds() == null || request.batchHolds().isNull()) return call.proceed();
        var service = services.getIfAvailable();
        if (service == null) throw OrderApiException.conflict("BATCH_HOLDS_NOT_ENABLED", "Batch holds at checkout are not enabled");
        var holds = BatchHoldCheckout.parse(request.batchHolds());
        String authorization = RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes web
            ? web.getRequest().getHeader(HttpHeaders.AUTHORIZATION) : null;
        if (!oneAtATime.enter(call.getArgs()[0])) {
            throw OrderApiException.serviceUnavailable("BATCH_HOLDS_BUSY", "Checkout with batch holds is busy. Please try again.");
        }
        try {
            return runBound(call, service, holds, authorization);
        } finally {
            oneAtATime.leave(call.getArgs()[0]);
        }
    }

    private Object runBound(ProceedingJoinPoint call, BatchHoldCheckout service, java.util.Map<java.util.UUID, java.util.UUID> holds, String authorization) {
        return tx.execute(status -> {
            CheckoutResponse result;
            try {
                result = (CheckoutResponse) call.proceed();
            } catch (RuntimeException | Error e) {
                throw e;
            } catch (Throwable e) {
                throw new IllegalStateException("Checkout creation failed", e);
            }
            service.bind(result, holds, authorization);
            return result;
        });
    }

    @Around("execution(* in.craves.order.service.PaymentCallbackService.markCheckoutPaid(..))")
    public Object paid(ProceedingJoinPoint call) throws Throwable {
        Object result = call.proceed();
        BatchHoldCheckout.markPaid(db, (java.util.UUID) call.getArgs()[0]);
        return result;
    }
}
