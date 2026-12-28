package in.craves.order.delivery;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import in.craves.order.delivery.KitchenPrivacy.Point;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class KitchenPrivacyTest {
    private static final Point KITCHEN = new Point(17.50000, 78.40000);
    private static final UUID SALT = UUID.fromString("3f0d6c1e-5a55-4d6b-9a0e-2f6b8f3b7c11");
    /** 0, 111, 221, 442 and 885 metres north of the point 17.50000, 78.40000. */
    private static final String NORTHWARD = "_~xiB_oo}MgE?gE?oK?_X?";

    @Test
    void thePinIsAHundredMetresFromTheKitchen() {
        for (int i = 0; i < 200; i++) {
            Point pin = KitchenPrivacy.pin(UUID.randomUUID(), SALT, KITCHEN);
            assertEquals(100, KitchenPrivacy.metres(KITCHEN, pin), 1);
        }
    }

    @Test
    void aKitchenAlwaysGetsTheSamePin() {
        UUID kitchen = UUID.randomUUID();
        assertEquals(KitchenPrivacy.pin(kitchen, SALT, KITCHEN), KitchenPrivacy.pin(kitchen, SALT, KITCHEN));
    }

    @Test
    void theDirectionNeedsTheSalt() {
        UUID kitchen = UUID.randomUUID();
        assertNotEquals(KitchenPrivacy.pin(kitchen, SALT, KITCHEN), KitchenPrivacy.pin(kitchen, UUID.randomUUID(), KITCHEN));
    }

    @Test
    void theHiddenCircleReachesTwoHundredMetresPastTheRealKitchenOnEverySide() {
        Point pin = KitchenPrivacy.pin(UUID.randomUUID(), SALT, KITCHEN);
        for (int degrees = 0; degrees < 360; degrees += 10) {
            assertTrue(KitchenPrivacy.hidden(pin, KitchenPrivacy.move(KITCHEN, 198, Math.toRadians(degrees))), degrees + " degrees");
        }
        assertFalse(KitchenPrivacy.hidden(pin, KitchenPrivacy.move(KITCHEN, 402, 0)));
    }

    @Test
    void thePathStartsAfterTheHiddenCircle() {
        // The pin is the path's own start here, so the points at 0, 111 and 221 m go and those at 442 and 885 m stay.
        assertEquals("_wyiB_oo}M_X?", KitchenPrivacy.pathOutside(KITCHEN, NORTHWARD));
    }

    @Test
    void aPathThatNeverComesNearIsUnchanged() {
        assertEquals(NORTHWARD, KitchenPrivacy.pathOutside(new Point(17.40, 78.40), NORTHWARD));
    }

    @Test
    void aPathThatEndsInsideTheHiddenCircleIsDropped() {
        assertNull(KitchenPrivacy.pathOutside(new Point(17.50795, 78.40000), NORTHWARD));
    }

    @Test
    void aBrokenOrMissingPathIsDropped() {
        assertNull(KitchenPrivacy.pathOutside(KITCHEN, "abc"));
        assertNull(KitchenPrivacy.pathOutside(KITCHEN, "_~xiB"));
        assertNull(KitchenPrivacy.pathOutside(KITCHEN, ""));
        assertNull(KitchenPrivacy.pathOutside(KITCHEN, null));
    }
}
