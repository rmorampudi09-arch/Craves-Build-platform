package in.craves.advanced.kitchencapacity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import in.craves.advanced.platform.web.ApiProblem;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** M24b: while checkout takes batch holds, a customer cannot confirm a hold themselves (it is confirmed after payment). */
class KitchenCapacityCheckoutSwitchTest {
    @Test
    void confirmIsLeftToCheckoutWhileTheSwitchIsOn() {
        var controller = new KitchenCapacityController(null, null, true); // never reaches the service
        var confirm = assertThrows(ApiProblem.class,
                () -> controller.confirmHold(UUID.randomUUID(), new KitchenCapacityDtos.HoldConfirmation(UUID.randomUUID())));
        assertEquals(409, confirm.status());
        assertEquals("HOLD_CONFIRMED_BY_CHECKOUT", confirm.code());
    }
}
