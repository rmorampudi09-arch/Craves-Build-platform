package in.craves.order.service;

import java.util.Map;
import java.util.UUID;

/**
 * A check a checkout must pass before its transaction opens, made with no database connection held and outside every
 * checkout gate. It may refuse the checkout by throwing; anything it cannot decide must let the checkout through.
 */
public interface CheckoutPrecheck {
    /** dishes: menu item id to quantity, as the cart stood when it was read; called only for a checkout that sent no menu options. */
    void beforeCheckoutWithoutOptions(Map<UUID, Integer> dishes);
}
