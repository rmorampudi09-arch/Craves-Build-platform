package in.craves.notification.service;

import in.craves.notification.api.CreateNotificationRequest;
import in.craves.notification.domain.NotificationChannel;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/** Which in-app notices also go to the person's phone: all of them once CRAVES_NOTIFICATION_PUSH_ENABLED is on. */
@Component
@ConfigurationProperties(prefix = "craves.notification.push")
public class PushPolicyProperties {
    private boolean enabled = false;

    /** Rider phones have their own path (RealtimePushSender), and a team alert belongs to a Craves mailbox. */
    public boolean shouldFanOut(CreateNotificationRequest request, NotificationChannel channel) {
        return enabled && channel == NotificationChannel.IN_APP && !"TEAM_ALERT".equals(request.targetType())
            && !"RIDER".equalsIgnoreCase(request.userRole());
    }

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }
}
