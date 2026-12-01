package in.craves.advanced.tastedata;

import in.craves.advanced.platform.data.PersonalDataContributor;
import in.craves.advanced.platform.data.Sql;
import in.craves.advanced.platform.security.CurrentUser;
import in.craves.advanced.platform.web.ApiProblem;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/advanced/my-taste-data")
public class TasteDataController {
    public record Consent(@NotNull Boolean personalization, @NotNull Boolean productAnalytics, Instant updatedAt) { }

    public record ErasureReceipt(UUID receiptId, int recordsErased, List<String> modules, Instant erasedAt) { }

    private final List<PersonalDataContributor> contributors;
    private final PersonalDataEraser eraser;
    private final JdbcTemplate jdbc;
    private final Clock clock;

    public TasteDataController(List<PersonalDataContributor> contributors, PersonalDataEraser eraser, JdbcTemplate jdbc, Clock clock) {
        this.contributors = contributors;
        this.eraser = eraser;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @GetMapping("/consent")
    public ResponseEntity<Consent> consent() {
        return ok(consentOf(CurrentUser.id()));
    }

    @PutMapping("/consent")
    public ResponseEntity<Consent> setConsent(@Valid @RequestBody Consent consent) {
        UUID person = CurrentUser.id();
        jdbc.update("INSERT INTO adv_taste_data.consent (person_id, personalization, product_analytics, updated_at) VALUES (?,?,?,?) "
                        + "ON CONFLICT (person_id) DO UPDATE SET personalization = EXCLUDED.personalization, "
                        + "product_analytics = EXCLUDED.product_analytics, updated_at = EXCLUDED.updated_at",
                person, consent.personalization(), consent.productAnalytics(), Sql.ts(clock.instant()));
        return ok(consentOf(person));
    }

    /** Everything the advanced features keep about the caller, module by module. Modules that are switched off are skipped. */
    @GetMapping("/export")
    public ResponseEntity<Map<String, Object>> export() {
        UUID person = CurrentUser.id();
        Map<String, Object> export = new LinkedHashMap<>();
        export.put("personId", person);
        export.put("exportedAt", clock.instant());
        export.put("consent", consentOf(person));
        for (PersonalDataContributor contributor : contributors) {
            if (eraser.usable(contributor.moduleId())) export.put(contributor.moduleId(), contributor.export(person));
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header("Content-Disposition", "attachment; filename=\"craves-taste-data.json\"").body(export);
    }

    /** Erases the caller's own data in every module. Requires the header {@code X-Confirm-Erase: ERASE}. */
    @DeleteMapping
    @Transactional
    public ResponseEntity<ErasureReceipt> erase(@RequestHeader(value = "X-Confirm-Erase", required = false) String confirm) {
        if (!"ERASE".equals(confirm)) throw ApiProblem.badRequest("CONFIRMATION_REQUIRED", "Send X-Confirm-Erase: ERASE to erase your data");
        UUID person = CurrentUser.id();
        Instant now = clock.instant();
        // An erase re-labels or deletes the rows the per-person limits count, so repeating it would reset every limit.
        if (Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM adv_taste_data.erasure_receipt WHERE person_id = ? AND created_at > ?)",
                Boolean.class, person, Sql.ts(now.minus(Duration.ofHours(24)))))) {
            throw new ApiProblem(429, "ERASE_RECENTLY_DONE", "Your data was erased in the last 24 hours; try again tomorrow");
        }
        PersonalDataEraser.Erased erased = eraser.erase(person);
        UUID receipt = UUID.randomUUID();
        jdbc.update("INSERT INTO adv_taste_data.erasure_receipt (id, person_id, records, modules, created_at) VALUES (?,?,?,?,?)",
                receipt, person, erased.records(), erased.modules().toArray(String[]::new), Sql.ts(now));
        return ok(new ErasureReceipt(receipt, erased.records(), erased.modules(), now));
    }

    private Consent consentOf(UUID person) {
        return jdbc.query("SELECT personalization, product_analytics, updated_at FROM adv_taste_data.consent WHERE person_id = ?",
                (rs, i) -> new Consent(rs.getBoolean(1), rs.getBoolean(2), Sql.instant(rs, "updated_at")), person)
                .stream().findFirst().orElse(new Consent(false, false, null));
    }

    private static <T> ResponseEntity<T> ok(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
