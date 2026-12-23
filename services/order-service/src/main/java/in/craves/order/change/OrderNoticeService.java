package in.craves.order.change;

import in.craves.order.change.OrderChangeDtos.OrderNotice;
import in.craves.order.change.OrderChangeDtos.OrderNoticeRequest;
import in.craves.order.change.OrderChangeDtos.PartyNotice;
import in.craves.order.change.OrderChangeDtos.PartyNoticeRequest;
import in.craves.order.domain.OrderNumber;
import in.craves.order.exception.OrderApiException;
import in.craves.order.service.CatalogClient;
import in.craves.order.service.NotificationOutboxEvent;
import in.craves.order.service.NotificationOutboxRepository;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** In-app notices about a proposed order change, a dispute or a party request. Texts are fixed here: nothing a person typed is ever sent on. */
@Service
public class OrderNoticeService {
    private final JdbcTemplate db;
    private final NotificationOutboxRepository outbox;
    private final CatalogClient catalog;

    public OrderNoticeService(JdbcTemplate db, NotificationOutboxRepository outbox, CatalogClient catalog) {
        this.db = db;
        this.outbox = outbox;
        this.catalog = catalog;
    }

    public void send(UUID orderId, OrderNoticeRequest request) {
        OrderNotice notice = request.notice();
        String receiver = notice.toChef() ? "chef_identity_id" : "customer_identity_id";
        UUID person = db.queryForList("SELECT " + receiver + " FROM order_schema.customer_order WHERE id = ?", UUID.class, orderId)
            .stream().findFirst().orElseThrow(() -> OrderApiException.notFound("ORDER_NOT_FOUND", "The requested order was not found."));
        outbox.savePending(new NotificationOutboxEvent(
            "order-notice:" + notice.name() + ":" + request.id(),
            // The app and the website hide ORDER_ notices from a chef: those are about food the chef bought.
            (notice.toChef() ? "CHEF_" : "") + notice.name(),
            "ORDER",
            orderId,
            person,
            notice.toChef() ? "CHEF" : "CUSTOMER",
            "IN_APP",
            notice.name() + "_IN_APP",
            notice.title(),
            notice.body().formatted("#" + OrderNumber.of(orderId)),
            "ORDER",
            orderId,
            Map.of("orderId", orderId.toString())
        ));
    }

    public void sendParty(UUID requestId, PartyNoticeRequest request) {
        PartyNotice notice = request.notice();
        outbox.savePending(new NotificationOutboxEvent(
            "party-notice:" + notice.name() + ":" + request.id(),
            (notice.toChef() ? "CHEF_" : "") + notice.name(),
            "PARTY_REQUEST",
            requestId,
            notice.toChef() ? catalog.getKitchen(request.kitchenId()).identityId() : request.customerIdentityId(),
            notice.toChef() ? "CHEF" : "CUSTOMER",
            "IN_APP",
            notice.name() + "_IN_APP",
            notice.title(),
            notice.body(),
            "PARTY_REQUEST",
            requestId,
            Map.of("partyRequestId", requestId.toString())
        ));
    }
}
