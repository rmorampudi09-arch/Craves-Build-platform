package in.craves.subscription.custom;

import in.craves.subscription.exception.ApiException;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/** The custom meal plan switch and waiting times. Off: every route except the config answers 404. */
@Component
@ConfigurationProperties(prefix = "craves.subscription.custom-plans")
public class CustomPlanProperties {
    private static final int DEFAULT_HOURS = 24;

    private boolean enabled = false;
    private int chefAnswerHours = DEFAULT_HOURS;
    private int customerAnswerHours = DEFAULT_HOURS;
    private int payHours = DEFAULT_HOURS;

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public int getChefAnswerHours() {
        return chefAnswerHours < 1 ? DEFAULT_HOURS : chefAnswerHours;
    }

    public void setChefAnswerHours(int chefAnswerHours) {
        this.chefAnswerHours = chefAnswerHours;
    }

    public int getCustomerAnswerHours() {
        return customerAnswerHours < 1 ? DEFAULT_HOURS : customerAnswerHours;
    }

    public void setCustomerAnswerHours(int customerAnswerHours) {
        this.customerAnswerHours = customerAnswerHours;
    }

    public int getPayHours() {
        return payHours < 1 ? DEFAULT_HOURS : payHours;
    }

    public void setPayHours(int payHours) {
        this.payHours = payHours;
    }

    public void requireEnabled() {
        if (!enabled) {
            throw ApiException.notFound("CUSTOM_PLANS_DISABLED", "Custom meal plans are not available yet");
        }
    }
}
