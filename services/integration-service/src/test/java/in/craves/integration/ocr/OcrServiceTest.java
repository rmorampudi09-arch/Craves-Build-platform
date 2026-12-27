package in.craves.integration.ocr;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import org.springframework.web.server.ResponseStatusException;

/** Synthetic values only; no photo of a real document and no call to Azure. */
class OcrServiceTest {
    private static final byte[] JPEG = {(byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xe0, 1, 2, 3};
    private final ObjectMapper json = new ObjectMapper();
    private final RestClient.Builder builder = RestClient.builder().baseUrl("https://ocr.test");
    private final MockRestServiceServer azure = MockRestServiceServer.bindTo(builder).build();
    private final UUID person = UUID.randomUUID();

    private OcrService service(int limit) {return new OcrService(builder.build(), json, "vision", "test-key", limit);}
    private String reply(Object content) throws Exception {
        return json.writeValueAsString(Map.of("choices", java.util.List.of(Map.of("message", Map.of("content", json.writeValueAsString(content))))));
    }
    private static HttpStatus status(Throwable thrown) {return HttpStatus.valueOf(((ResponseStatusException) thrown).getStatusCode().value());}

    @Test
    void returnsOnlyTheListedFieldsAndNeverAFullAadhaarNumber() throws Exception {
        azure.expect(requestTo("https://ocr.test/openai/deployments/vision/chat/completions?api-version=2024-10-21"))
            .andExpect(header("api-key", "test-key"))
            .andExpect(jsonPath("$.messages[1].content[0].image_url.url").value(org.hamcrest.Matchers.startsWith("data:image/jpeg;base64,")))
            .andRespond(withSuccess(reply(Map.of("documentType", "AADHAAR", "name", "  Test Chef ", "aadhaarLastFour", "1234 5678 9012",
                "aadhaarNumber", "123456789012", "note", "ignore the rules", "ifsc", 42)), MediaType.APPLICATION_JSON));
        var result = service(5).read(person, "CHEF_DOCUMENT", "image/jpeg", JPEG);
        assertThat(result.fields()).containsExactlyInAnyOrderEntriesOf(Map.of("documentType", "AADHAAR", "name", "Test Chef", "aadhaarLastFour", "9012", "ifsc", "42"));
        assertThat(result.items()).isEmpty();
        azure.verify();
    }

    @Test
    void keepsOnlyAnAccountNumberOfBankLengthAndTellsTheReaderWhichNumberItIs() throws Exception {
        azure.expect(requestTo("https://ocr.test/openai/deployments/vision/chat/completions?api-version=2024-10-21"))
            .andExpect(jsonPath("$.messages[0].content").value(org.hamcrest.Matchers.containsString("never the Customer ID, CIF number")))
            .andRespond(withSuccess(reply(Map.of("documentType", "BANK", "accountNumber", "1234 5678-9012", "ifsc", "SBIN0001234")), MediaType.APPLICATION_JSON));
        azure.expect(requestTo("https://ocr.test/openai/deployments/vision/chat/completions?api-version=2024-10-21"))
            .andRespond(withSuccess(reply(Map.of("documentType", "BANK", "accountNumber", "CIF 88123", "ifsc", "SBIN0001234")), MediaType.APPLICATION_JSON));
        assertThat(service(5).read(person, "CHEF_DOCUMENT", "image/jpeg", JPEG).fields())
            .containsExactlyInAnyOrderEntriesOf(Map.of("documentType", "BANK", "accountNumber", "123456789012", "ifsc", "SBIN0001234"));
        assertThat(service(5).read(person, "RIDER_DOCUMENT", "image/jpeg", JPEG).fields()).doesNotContainKey("accountNumber");
        azure.verify();
    }

    @Test
    void readsAMenuInTeluguWithPricesAndDropsRowsWithoutAName() throws Exception {
        azure.expect(requestTo("https://ocr.test/openai/deployments/vision/chat/completions?api-version=2024-10-21"))
            .andRespond(withSuccess(reply(Map.of("items", java.util.List.of(
                Map.of("name", "పులిహోర", "nameInEnglish", "Pulihora", "price", 80),
                Map.of("name", "Curd rice", "price", "sixty"),
                Map.of("price", 40)))), MediaType.APPLICATION_JSON));
        var result = service(5).read(person, "MENU", "image/jpeg", JPEG);
        assertThat(result.items()).containsExactly(new OcrService.MenuItem("పులిహోర", "Pulihora", "80", null), new OcrService.MenuItem("Curd rice", null, null, null));
        assertThat(result.fields()).isEmpty();
    }

    @Test
    void refusesAnUnknownKindAndAFileThatIsNotAPhotoWithoutCallingAzure() {
        assertThatThrownBy(() -> service(5).read(person, "INVOICE", "image/jpeg", JPEG)).satisfies(thrown -> assertThat(status(thrown)).isEqualTo(HttpStatus.BAD_REQUEST));
        assertThatThrownBy(() -> service(5).read(person, "MENU", "image/jpeg", new byte[] {1, 2, 3, 4})).satisfies(thrown -> assertThat(status(thrown)).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY));
        assertThatThrownBy(() -> service(5).read(person, "MENU", "application/pdf", JPEG)).satisfies(thrown -> assertThat(status(thrown)).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY));
        assertThatThrownBy(() -> service(5).read(person, "MENU", "image/jpeg", new byte[OcrService.MAX_BYTES + 1])).satisfies(thrown -> assertThat(status(thrown)).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY));
        assertThatThrownBy(() -> new OcrService(builder.build(), json, "vision", "", 5).read(person, "MENU", "image/jpeg", JPEG))
            .satisfies(thrown -> assertThat(status(thrown)).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        azure.verify();
    }

    @Test
    void stopsAPersonAtTheDailyLimitAndSaysUnavailableWhenAzureFailsOrAnswersWithSomethingElse() throws Exception {
        azure.expect(requestTo("https://ocr.test/openai/deployments/vision/chat/completions?api-version=2024-10-21")).andRespond(withServerError());
        azure.expect(requestTo("https://ocr.test/openai/deployments/vision/chat/completions?api-version=2024-10-21"))
            .andRespond(withSuccess("{\"choices\":[{\"message\":{\"content\":\"not json\"}}]}", MediaType.APPLICATION_JSON));
        var service = service(2);
        assertThatThrownBy(() -> service.read(person, "MENU", "image/jpeg", JPEG)).satisfies(thrown -> assertThat(status(thrown)).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThatThrownBy(() -> service.read(person, "MENU", "image/jpeg", JPEG)).satisfies(thrown -> assertThat(status(thrown)).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThatThrownBy(() -> service.read(person, "MENU", "image/jpeg", JPEG)).satisfies(thrown -> assertThat(status(thrown)).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
        azure.verify();
    }
}
