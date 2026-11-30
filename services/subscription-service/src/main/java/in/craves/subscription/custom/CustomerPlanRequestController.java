package in.craves.subscription.custom;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/subscriptions/plan-requests")
public class CustomerPlanRequestController {
    public record ConfigResponse(boolean enabled, int chefAnswerHours, int customerAnswerHours, int payHours) {}

    private final CustomPlanProperties properties;

    public CustomerPlanRequestController(CustomPlanProperties properties) {
        this.properties = properties;
    }

    /** Served even when the switch is off, so the app can decide whether to show the feature. */
    @GetMapping("/config")
    public ConfigResponse config() {
        return new ConfigResponse(properties.isEnabled(), properties.getChefAnswerHours(),
            properties.getCustomerAnswerHours(), properties.getPayHours());
    }
}
