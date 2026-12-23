package in.craves.notification.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.annotation.JsonAutoDetect;
import com.fasterxml.jackson.annotation.PropertyAccessor;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.Message;
import in.craves.notification.delivery.NotificationDeliveryModels.DeliveryResult;
import in.craves.notification.delivery.NotificationDeliveryModels.DeliveryWorkItem;
import in.craves.notification.delivery.NotificationDeliveryModels.PushDevice;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;

/** A person whose last phone went away after the push was queued is skipped, not retried until it is dead-lettered. */
class NotificationDeliveryWorkerPushTest {
    private final NotificationDeliveryRepository repository = mock(NotificationDeliveryRepository.class);
    private final FcmPushAdapter adapter = mock(FcmPushAdapter.class);
    private final DeliveryWorkItem item = new DeliveryWorkItem(UUID.randomUUID(), UUID.randomUUID(), "PUSH", null, "Title", "Body", "ORDER",
        UUID.randomUUID(), Map.of(), 5, 1, UUID.randomUUID(), "chef");

    @SuppressWarnings("unchecked")
    private void deliver(PushDevice... devices) {
        NotificationDeliveryProperties properties = new NotificationDeliveryProperties();
        properties.setPushEnabled(true);
        ObjectProvider<FcmPushAdapter> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(adapter);
        when(repository.claim(eq("PUSH"), anyInt(), anyInt(), anyInt())).thenReturn(List.of(item));
        when(repository.activePushDevices(item.recipientIdentityId())).thenReturn(List.of(devices));
        new NotificationDeliveryWorker(properties, repository, provider, mock(ObjectProvider.class), mock(ObjectProvider.class)).deliver();
    }

    @Test
    void noPhoneLeftIsSkipped() {
        deliver();
        verify(repository).skip(item, "Recipient has no active push device");
        verify(repository, never()).markFailure(any(), anyInt(), anyInt(), any(), any());
        verifyNoInteractions(adapter);
    }

    @Test
    void aPhoneGetsIt() {
        PushDevice phone = new PushDevice(UUID.randomUUID(), "token", "hash");
        DeliveryResult result = new DeliveryResult("firebase-cloud-messaging", "message-1");
        when(adapter.send(item, phone)).thenReturn(result);
        deliver(phone);
        verify(repository).markSent(item, result);
        verify(repository, never()).skip(any(), any());
    }

    @Test
    void theMessageIsUrgentAndSaysWhichSideOfTheAppToOpen() throws Exception {
        FirebaseMessaging fcm = mock(FirebaseMessaging.class);
        var message = ArgumentCaptor.forClass(Message.class);
        when(fcm.send(message.capture())).thenReturn("message-1");
        new FcmPushAdapter(fcm).send(item, new PushDevice(UUID.randomUUID(), "token", "hash"));
        new FcmPushAdapter(fcm).send(new DeliveryWorkItem(item.requestId(), item.recipientIdentityId(), "PUSH", null, "Title", "Body", null,
            null, Map.of(), 5, 1, item.lockToken(), "ADMIN"), new PushDevice(UUID.randomUUID(), "token", "hash"));

        // Message has no getters: read it field by field, as RealtimePushSenderTest does.
        ObjectMapper fields = new ObjectMapper().setVisibility(PropertyAccessor.ALL, JsonAutoDetect.Visibility.NONE)
            .setVisibility(PropertyAccessor.FIELD, JsonAutoDetect.Visibility.ANY);
        JsonNode sent = fields.valueToTree(message.getAllValues().get(0));
        assertThat(fields.convertValue(sent.get("data"), Map.class)).isEqualTo(
            Map.of("targetType", "ORDER", "targetId", item.targetId().toString(), "role", "CHEF"));
        assertThat(sent.at("/androidConfig/priority").asText()).isEqualTo("high");
        assertThat(sent.at("/androidConfig/notification").isNull()).isTrue(); // the app names its own default channel
        assertThat(sent.at("/notification/title").asText()).isEqualTo("Title");
        JsonNode other = fields.valueToTree(message.getAllValues().get(1));
        assertThat(other.at("/data/role").isMissingNode()).isTrue();
    }
}
