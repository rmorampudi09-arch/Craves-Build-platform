package in.craves.order.change;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class OrderChangeDtos {
    private OrderChangeDtos() {
    }

    public enum ChangeKind { ORDER_CHANGED, DISPUTE_RESOLVED }

    /** kind is the amendment's own word (REMOVE, REDUCE, REPLACE, ADJUST); substituteName only when the dish was replaced. */
    public record ChangedLine(
        @NotNull UUID orderItemId,
        @NotBlank @Size(max = 20) String kind,
        @NotBlank @Size(max = 200) String itemName,
        @Min(0) int quantityBefore,
        @Min(0) int quantityAfter,
        @JsonInclude(JsonInclude.Include.NON_NULL) @Size(max = 200) String substituteName
    ) {
    }

    /**
     * id: the agreed change or the dispute, so sending it again changes nothing. amountPaise: for ORDER_CHANGED the food taken off
     * at the order's own prices (this service adds the GST on it); for DISPUTE_RESOLVED the refund that was decided.
     */
    public record OrderChangeRequest(
        @NotNull UUID id,
        @NotNull ChangeKind kind,
        @Min(0) @Max(100_000_000) long amountPaise,
        @NotNull @Size(max = 30) List<@Valid ChangedLine> lines
    ) {
    }

    /** Who is told what about a proposed change or a dispute; %s is the order number. */
    public enum OrderNotice {
        ORDER_CHANGE_ASKED(true, "Order change requested", "The customer asked to change order %s. Please answer soon."),
        ORDER_CHANGE_SUGGESTED(false, "Order change suggested", "The kitchen suggests a change to your order %s. Please answer soon."),
        ORDER_CHANGE_ACCEPTED_BY_CHEF(false, "Order change accepted", "The kitchen accepted your change to order %s."),
        ORDER_CHANGE_DECLINED_BY_CHEF(false, "Order change declined", "The kitchen could not make your change to order %s. The order stays as it was."),
        ORDER_CHANGE_ACCEPTED_BY_CUSTOMER(true, "Order change accepted", "The customer accepted your change to order %s. Cook the changed order."),
        ORDER_CHANGE_DECLINED_BY_CUSTOMER(true, "Order change declined", "The customer declined your change to order %s. The order stays as it was."),
        ORDER_DISPUTE_OPENED(true, "Customer reported a problem", "A customer reported a problem with order %s. Tell us your side."),
        ORDER_DISPUTE_DECIDED(false, "We decided on your report", "We decided on the problem you reported for order %s. Open it to see the answer.");

        private final boolean toChef;
        private final String title;
        private final String body;

        OrderNotice(boolean toChef, String title, String body) {
            this.toChef = toChef;
            this.title = title;
            this.body = body;
        }

        boolean toChef() {
            return toChef;
        }

        String title() {
            return title;
        }

        String body() {
            return body;
        }
    }

    /** id: the change or dispute the notice is about, so each notice is sent once. */
    public record OrderNoticeRequest(@NotNull UUID id, @NotNull OrderNotice notice) {
    }

    /** NOT_NEEDED: the whole order already ended with a full refund. */
    public record OrderChangeResult(String result, BigDecimal refundAmount) {
    }

    /** refundAmount and refundStatus are left out for the chef, when nothing goes back, and the amount when a discount lowers it. */
    public record OrderChangeView(
        UUID id,
        ChangeKind kind,
        List<ChangedLine> lines,
        @JsonInclude(JsonInclude.Include.NON_NULL) BigDecimal refundAmount,
        @JsonInclude(JsonInclude.Include.NON_NULL) String refundStatus,
        Instant changedAt
    ) {
    }

    /** cancelUntil: only while canCancel, and only when the order has a time limit besides the chef's answer. */
    public record OrderChangesResponse(
        boolean canCancel,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant cancelUntil,
        BigDecimal refundedTotal,
        List<OrderChangeView> changes
    ) {
    }
}
