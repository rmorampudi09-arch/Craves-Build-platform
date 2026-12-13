package in.craves.integration.fleet.admin;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.integration.fleet.FleetApiException;
import in.craves.integration.fleet.FleetRoleClient;
import in.craves.integration.fleet.FleetRules;
import in.craves.integration.fleet.FleetStorage;
import in.craves.integration.fleet.admin.FleetAdminModels.Admin;
import in.craves.integration.fleet.admin.FleetAdminModels.AuditEntry;
import in.craves.integration.fleet.admin.FleetAdminModels.AuditPage;
import in.craves.integration.fleet.admin.FleetAdminModels.FileContent;
import in.craves.integration.fleet.admin.FleetAdminModels.NewRider;
import in.craves.integration.fleet.admin.FleetAdminModels.PayoutAccount;
import in.craves.integration.fleet.admin.FleetAdminModels.PayoutAccountInput;
import in.craves.integration.fleet.admin.FleetAdminModels.PhoneHealth;
import in.craves.integration.fleet.admin.FleetAdminModels.RiderDetail;
import in.craves.integration.fleet.admin.FleetAdminModels.RiderDevice;
import in.craves.integration.fleet.admin.FleetAdminModels.RiderDocument;
import in.craves.integration.fleet.admin.FleetAdminModels.RiderHeader;
import in.craves.integration.fleet.admin.FleetAdminModels.RiderOffer;
import in.craves.integration.fleet.admin.FleetAdminModels.RiderPage;
import in.craves.integration.fleet.admin.FleetAdminModels.RiderSummary;
import in.craves.integration.fleet.admin.FleetAdminModels.RiderVehicle;
import in.craves.integration.fleet.admin.FleetAdminModels.SelfieQueue;
import in.craves.integration.fleet.admin.FleetAdminModels.SelfieReview;
import in.craves.integration.fleet.admin.FleetAdminModels.Shift;
import in.craves.integration.fleet.admin.FleetAdminModels.StatusEvent;
import in.craves.integration.fleet.admin.FleetAdminModels.StatusEventInput;
import in.craves.integration.fleet.admin.FleetAdminModels.VehicleInput;
import in.craves.integration.fleet.admin.FleetAdminModels.ZoneBanner;
import in.craves.integration.fleet.engine.FleetEngineFeed;
import in.craves.integration.fleet.rider.FleetShiftService;
import in.craves.integration.fleet.rider.RiderDataExport;
import in.craves.integration.fleet.trip.FleetTripModels.OfferReason;
import in.craves.integration.payout.bank.BankDataCipher;
import in.craves.integration.payout.bank.BankOnboardingModels;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Ops actions on riders. Every action is audited (actor, action, target, reason, time) in fleet_schema.admin_audit.
 * A mutation's audit row also stores its Idempotency-Key, request hash and response in the same transaction, so a
 * retry with the same key and body returns the first result and a different body is 409 IDEMPOTENCY_KEY_REUSED.
 */
@Service
@ConditionalOnProperty(name = "craves.fleet.enabled", havingValue = "true")
public class FleetAdminService {
    static final int RIDER_PAGE = 50;
    static final int AUDIT_PAGE = 100;
    private static final Set<String> STATUSES = Set.of("NOT_RIDER", "PENDING", "ACTIVE", "SUSPENDED", "DEACTIVATED");
    // The console's tabs, in order: ops's turn first, then the rider's, then everyone working or not.
    static final List<String> STAGES = List.of("REVIEW", "FIXES", "APPLYING", "ACTIVE", "SUSPENDED", "DEACTIVATED");
    private static final Set<String> LANGUAGES = Set.of("en", "te", "hi");
    private static final Set<String> KINDS = Set.of("SAFETY_PAUSE", "NOTICE", "RESTORE", "DEACTIVATE");
    private static final Set<String> SELFIE_STATES = Set.of("PENDING", "APPROVED", "REJECTED");
    static final String RIDER_PHONE = FleetRules.RIDER_PHONE;
    static final String VEHICLE_REGISTRATION = FleetRules.VEHICLE_REGISTRATION;
    // Ends every showing banner. The GREATEST keeps ends_at after starts_at should a banner start in the same instant.
    private static final String END_BANNERS =
        "UPDATE fleet_schema.ops_banner SET ends_at = GREATEST(now(), starts_at + INTERVAL '1 microsecond') WHERE ends_at > now()";
    /**
     * One row per rider, read as the subquery s, with the application stage worked out from what is stored
     * (docs/riders/FLOWS.md): the latest photo of each required document (by vehicle kind) and the payout account. A rider
     * still PENDING is APPLYING while anything was never sent, FIXES while a photo or the account must be sent again, and in
     * REVIEW once everything is in; ready_since is when the last item arrived.
     */
    static final String SUMMARY = """
        SELECT r.id, r.name, r.phone, r.status, r.created_at, r.language, r.vehicle_reg_number, r.vehicle_kind, r.vehicle_label,
          (SELECT count(*) FROM (SELECT DISTINCT ON (d.type) d.status FROM fleet_schema.rider_document d WHERE d.rider_id = r.id
                                 ORDER BY d.type, d.uploaded_at DESC) l WHERE l.status = 'PENDING') AS pending_documents,
          EXISTS (SELECT 1 FROM fleet_schema.rider_device v WHERE v.rider_id = r.id AND v.state = 'PENDING_APPROVAL') AS pending_device,
          a.missing, a.to_fix, p.sent AS payout_sent,
          CASE WHEN r.status <> 'PENDING' THEN r.status
               WHEN a.missing > 0 OR NOT (p.sent OR p.returned) THEN 'APPLYING'
               WHEN a.to_fix > 0 OR p.returned THEN 'FIXES' ELSE 'REVIEW' END AS stage,
          CASE WHEN r.status = 'PENDING' AND a.missing = 0 AND a.to_fix = 0 AND p.sent
               THEN GREATEST(a.last_upload, p.sent_at) END AS ready_since
        FROM fleet_schema.rider r
        CROSS JOIN LATERAL (
          SELECT count(*) FILTER (WHERE l.status IS NULL) AS missing,
                 count(*) FILTER (WHERE l.status IN ('REJECTED', 'EXPIRED')) AS to_fix, max(l.uploaded_at) AS last_upload
          FROM unnest(%s) AS q(type)
          LEFT JOIN LATERAL (SELECT %s AS status, d.uploaded_at FROM fleet_schema.rider_document d
                             WHERE d.rider_id = r.id AND d.type = q.type ORDER BY d.uploaded_at DESC LIMIT 1) l ON true) a
        CROSS JOIN LATERAL (
          SELECT count(*) FILTER (WHERE x.state IN ('ACTIVE', 'SUBMITTED')) > 0 AS sent,
                 count(*) > 0 AND count(*) FILTER (WHERE x.state IN ('ACTIVE', 'SUBMITTED')) = 0 AS returned,
                 max(x.set_at) FILTER (WHERE x.state IN ('ACTIVE', 'SUBMITTED')) AS sent_at
          FROM fleet_schema.rider_payout_account x WHERE x.rider_id = r.id) p
        """.formatted(FleetRules.REQUIRED_DOCUMENTS_SQL, FleetRules.DOCUMENT_STATUS_SQL);
    private static final String DOCUMENT = "SELECT id, type, " + FleetRules.DOCUMENT_STATUS_SQL + " AS status, expires_on, reason, "
        + "reviewed_by_name, reviewed_at, uploaded_at FROM fleet_schema.rider_document ";
    private static final String DEVICE = "SELECT id, model, app_version, state, first_seen_at, approved_by_name, approved_at "
        + "FROM fleet_schema.rider_device ";
    private static final String EVENT = "SELECT id, kind, reason, evidence_summary, deadline, review_by, appeal_phone, approver_name, "
        + "created_at, status_after FROM fleet_schema.rider_status_event ";
    private static final String SELFIE = "SELECT s.id, s.rider_id, r.name, s.started_at, s.selfie_state, s.selfie_reason, "
        + "s.selfie_reviewed_by_name, s.selfie_reviewed_at, (SELECT d.id FROM fleet_schema.rider_document d WHERE d.rider_id = s.rider_id "
        + "AND d.type = 'PHOTO' AND d.status <> 'REJECTED' ORDER BY d.status = 'VERIFIED' DESC, d.uploaded_at DESC LIMIT 1) AS reference_photo_id "
        + "FROM fleet_schema.rider_shift s JOIN fleet_schema.rider r ON r.id = s.rider_id ";

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final FleetStorage storage;
    private final FleetRoleClient roles;
    private final BankDataCipher cipher;

    public FleetAdminService(JdbcTemplate jdbc, ObjectMapper json, FleetStorage storage, FleetRoleClient roles, BankDataCipher cipher) {
        this.jdbc = jdbc;
        this.json = json;
        this.storage = storage;
        this.roles = roles;
        this.cipher = cipher;
    }

    /** Phase 5: the fleet engine's feed while craves.fleet.engine.mode is shadow or live, else null. */
    private FleetEngineFeed engineFeed;

    @Autowired(required = false)
    public void setEngineFeed(FleetEngineFeed feed) {
        this.engineFeed = feed.on() ? feed : null;
    }

    @Transactional(readOnly = true)
    public RiderPage listRiders(String status, String search, String cursor) {
        return listRiders(status, null, search, cursor);
    }

    /** A page of riders, newest first, by status or application stage, with how many riders each stage holds (the tabs). */
    @Transactional(readOnly = true)
    public RiderPage listRiders(String status, String stage, String search, String cursor) {
        if (status != null && !STATUSES.contains(status)) {
            throw FleetApiException.invalid("Choose a valid status.");
        }
        if (stage != null && !STAGES.contains(stage)) {
            throw FleetApiException.invalid("Choose a valid stage.");
        }
        if (search != null && search.length() > 80) {
            throw FleetApiException.invalid("Search with at most 80 characters.");
        }
        StringBuilder where = new StringBuilder(" WHERE true");
        List<Object> args = new ArrayList<>();
        if (status != null) {
            where.append(" AND s.status = ?");
            args.add(status);
        }
        if (stage != null) {
            where.append(" AND s.stage = ?");
            args.add(stage);
        }
        String term = search == null ? "" : search.trim();
        if (term.matches("[0-9 ]+")) {
            where.append(" AND s.phone LIKE ?");
            args.add("%" + term.replace(" ", ""));
        } else if (!term.isEmpty()) {
            where.append(" AND s.name ILIKE ?");
            args.add("%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%");
        }
        Cursor after = Cursor.parse(cursor);
        if (after != null) {
            where.append(" AND (s.created_at, s.id) < (?, ?)");
            args.add(Timestamp.from(after.at()));
            args.add(after.id());
        }
        List<RiderSummary> riders = jdbc.query("SELECT * FROM (" + SUMMARY + ") s" + where + " ORDER BY s.created_at DESC, s.id DESC LIMIT "
            + (RIDER_PAGE + 1), (row, n) -> summary(row), args.toArray());
        String next = null;
        if (riders.size() > RIDER_PAGE) {
            riders = riders.subList(0, RIDER_PAGE);
            RiderSummary last = riders.get(RIDER_PAGE - 1);
            next = new Cursor(last.createdAt(), last.riderId()).encode();
        }
        Map<String, Integer> counts = new LinkedHashMap<>();
        STAGES.forEach(name -> counts.put(name, 0));
        for (Map<String, Object> row : jdbc.queryForList("SELECT s.stage, count(*) AS riders FROM (" + SUMMARY + ") s GROUP BY s.stage")) {
            counts.put((String) row.get("stage"), ((Number) row.get("riders")).intValue());
        }
        return new RiderPage(riders, next, counts);
    }

    @Transactional
    public Object createRider(Admin admin, UUID key, NewRider input) {
        String name = input == null || input.name() == null ? "" : input.name().trim();
        if (name.length() < 2 || name.length() > 120) {
            throw FleetApiException.invalid("Enter the rider's name as on their documents.");
        }
        if (input.phone() == null || !input.phone().matches(RIDER_PHONE)) {
            throw FleetApiException.invalid("Enter the phone as +91 and 10 digits.");
        }
        if (!LANGUAGES.contains(input.language())) {
            throw FleetApiException.invalid("Choose English, Telugu or Hindi.");
        }
        return once(admin, key, "RIDER_CREATED", write(input), () -> {
            UUID id = UUID.randomUUID();
            try {
                jdbc.update("INSERT INTO fleet_schema.rider (id, name, phone, language, created_by) VALUES (?, ?, ?, ?, ?)",
                    id, name, input.phone(), input.language(), admin.id());
            } catch (DuplicateKeyException exception) {
                throw FleetApiException.conflict("PHONE_IN_USE", "Another rider already has this phone number.");
            }
            RiderHeader rider = header(id);
            return new Done(new RiderSummary(rider.riderId(), rider.name(), rider.phoneMasked(), rider.status(), rider.pendingDocuments(),
                rider.pendingDevice(), rider.createdAt(), rider.stage(), rider.missingDocuments(), rider.documentsToFix(),
                rider.payoutAccountSent(), rider.readySince()), id, id.toString(), "Created rider " + name + " (" + rider.phoneMasked() + ").");
        });
    }

    /**
     * Phase 4: everything kept about a rider (RiderDataExport), for a rider who asked support for a copy (DPDP Act s.11).
     * Audited as RIDER_DATA_EXPORTED; 404 RIDER_NOT_FOUND.
     */
    @Transactional
    public Map<String, Object> dataExport(Admin admin, UUID riderId) {
        header(riderId);
        Map<String, Object> export = RiderDataExport.build(jdbc, riderId, Instant.now(), false);
        audit(admin, "RIDER_DATA_EXPORTED", riderId, riderId.toString(), "Downloaded the rider's data export.");
        return export;
    }

    @Transactional(readOnly = true)
    public RiderDetail getRider(UUID riderId) {
        // Read first: a change the rider makes while the rest is read then fails the decision safe, never confirms it unseen.
        String version = jdbc.queryForList(FleetApplicationService.VERSION, String.class, riderId).stream().findFirst().orElse(null);
        RiderHeader rider = header(riderId);
        // Each type's latest photo however many came after it (the review decides on those), then the newest of the rest.
        List<RiderDocument> documents = jdbc.query("SELECT * FROM (" + DOCUMENT + "WHERE rider_id = ? ORDER BY id IN (SELECT DISTINCT ON "
            + "(type) id FROM fleet_schema.rider_document WHERE rider_id = ? ORDER BY type, uploaded_at DESC) DESC, uploaded_at DESC "
            + "LIMIT 20) d ORDER BY uploaded_at DESC", (row, n) -> document(row), riderId, riderId);
        List<RiderDevice> devices = jdbc.query(DEVICE + "WHERE rider_id = ? ORDER BY first_seen_at DESC LIMIT 10",
            (row, n) -> device(row), riderId);
        PayoutAccount account = jdbc.query("SELECT method, masked_account, ifsc, holder_name, set_by_name, set_at "
            + "FROM fleet_schema.rider_payout_account WHERE rider_id = ? AND state = 'ACTIVE'", (row, n) -> payoutAccount(row), riderId)
            .stream().findFirst().orElse(null);
        PayoutAccount submitted = jdbc.query("SELECT method, masked_account, ifsc, holder_name, set_by_name, set_at "
            + "FROM fleet_schema.rider_payout_account WHERE rider_id = ? AND state = 'SUBMITTED'", (row, n) -> payoutAccount(row), riderId)
            .stream().findFirst().orElse(null);
        List<Shift> shifts = jdbc.query(SHIFT + "WHERE rider_id = ? ORDER BY started_at DESC LIMIT 20", (row, n) -> shift(row), riderId);
        List<StatusEvent> events = jdbc.query(EVENT + "WHERE rider_id = ? ORDER BY created_at DESC LIMIT 100",
            (row, n) -> statusEvent(row), riderId);
        List<RiderOffer> offers = jdbc.query("""
            SELECT o.id, o.trip_id, t.order_code, o.state, o.offered_at, o.pushed_at, o.push_result, o.rang_at, o.rang_channel,
                   o.reason::text AS reason
            FROM fleet_schema.trip_offer o JOIN fleet_schema.trip t ON t.id = o.trip_id
            WHERE o.rider_id = ? ORDER BY o.offered_at DESC, o.id LIMIT 20""",
            (row, n) -> new RiderOffer(row.getObject("id", UUID.class), row.getObject("trip_id", UUID.class), row.getString("order_code"),
                row.getString("state"), instant(row, "offered_at"), instant(row, "pushed_at"), row.getString("push_result"),
                instant(row, "rang_at"), row.getString("rang_channel"), offerReason(row.getString("reason"))), riderId);
        boolean pilot = Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM fleet_schema.test_mode_rider WHERE rider_id = ?)",
            Boolean.class, riderId));
        return new RiderDetail(rider, documents, devices, account, submitted, shifts, events, offers,
            FleetRules.requiredDocuments(rider.vehicleKind()), pilot, version);
    }

    /**
     * A shift with its heartbeat and the phone's latest health (stored by FleetLocationService from typed values). Battery
     * per hour counts only unplugged time, from 30 minutes on, as pilot_health.sql's battery_per_hour does.
     */
    private static final String SHIFT = """
        SELECT id, started_at, ended_at, selfie_state, selfie_reason, selfie_reviewed_by_name, in_zone_seconds, last_seen_at,
               max_silence_seconds, silences_over_60s, can_ring, health IS NOT NULL AS has_health,
               (health ->> 'batteryPct')::numeric::int AS battery_pct, (health ->> 'charging')::boolean AS charging,
               (health ->> 'powerSave')::boolean AS power_save, health ->> 'lastExitReason' AS last_exit_reason,
               (health ->> 'queuePending')::numeric::int AS queue_pending,
               (health ->> 'queueOldestAgeS')::numeric::int AS queue_oldest_age_s,
               CASE WHEN (health ->> 'unpluggedMin')::numeric >= 30
                    THEN round((health ->> 'drainPct')::numeric * 60 / (health ->> 'unpluggedMin')::numeric, 1) END AS battery_per_hour,
               CASE WHEN ended_at IS NULL THEN\s""" + FleetShiftService.BREAK_ENDS.formatted("rider_shift.id") + """
         END AS on_break_until
        FROM fleet_schema.rider_shift
        """;

    /** trip_offer.reason as written by the dispatcher; null when absent. */
    private OfferReason offerReason(String text) {
        try {
            return text == null ? null : json.readValue(text, OfferReason.class);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("trip_offer.reason must be an OfferReason", exception);
        }
    }

    private static Shift shift(ResultSet row) throws SQLException {
        Boolean canRing = (Boolean) row.getObject("can_ring");
        java.math.BigDecimal perHour = row.getBigDecimal("battery_per_hour");
        PhoneHealth phone = !row.getBoolean("has_health") && canRing == null ? null : new PhoneHealth(
            (Integer) row.getObject("battery_pct"), (Boolean) row.getObject("charging"), (Boolean) row.getObject("power_save"), canRing,
            perHour == null ? null : perHour.doubleValue(), row.getString("last_exit_reason"), (Integer) row.getObject("queue_pending"),
            (Integer) row.getObject("queue_oldest_age_s"));
        return new Shift(row.getObject("id", UUID.class), instant(row, "started_at"), instant(row, "ended_at"),
            row.getString("selfie_state"), row.getString("selfie_reason"), row.getString("selfie_reviewed_by_name"),
            row.getInt("in_zone_seconds"), instant(row, "last_seen_at"), row.getInt("max_silence_seconds"),
            row.getInt("silences_over_60s"), phone, instant(row, "on_break_until"));
    }

    @Transactional
    public FileContent documentContent(Admin admin, UUID riderId, UUID documentId) {
        Map<String, Object> row = jdbc.queryForList("SELECT type, blob_name, content_type, size_bytes FROM fleet_schema.rider_document "
            + "WHERE id = ? AND rider_id = ?", documentId, riderId).stream().findFirst()
            .orElseThrow(() -> FleetApiException.notFound("DOCUMENT_NOT_FOUND", "No such document for this rider."));
        String contentType = (String) row.get("content_type");
        byte[] bytes = storage.download((String) row.get("blob_name"), contentType, ((Number) row.get("size_bytes")).longValue());
        audit(admin, "DOCUMENT_VIEWED", riderId, documentId.toString(), "Viewed the " + row.get("type") + " file.", null, null, null);
        return new FileContent(contentType, bytes);
    }

    /** Verifies a PENDING document with the expiry date the reviewer read on it (required for the four riding documents). */
    @Transactional
    public Object approveDocument(Admin admin, UUID key, UUID riderId, UUID documentId, LocalDate expiresOn) {
        return once(admin, key, "DOCUMENT_VERIFIED", riderId + "/" + documentId + "\n" + expiresOn, () -> {
            RiderDocument document = verifyNow(admin, riderId, documentId, expiresOn);
            return new Done(document, riderId, documentId.toString(), "Verified the " + document.type()
                + (expiresOn == null ? "." : ", valid until " + expiresOn + "."));
        });
    }

    /**
     * Verifies a PENDING document of this rider in the caller's transaction, by this reviewer, with the expiry date read on
     * it. 404 DOCUMENT_NOT_FOUND, 409 DOCUMENT_NOT_PENDING, 422 EXPIRY_REQUIRED for the four riding documents.
     */
    public RiderDocument verifyNow(Admin admin, UUID riderId, UUID documentId, LocalDate expiresOn) {
        String type = jdbc.queryForList("SELECT type FROM fleet_schema.rider_document WHERE id = ? AND rider_id = ?", String.class,
            documentId, riderId).stream().findFirst()
            .orElseThrow(() -> FleetApiException.notFound("DOCUMENT_NOT_FOUND", "No such document for this rider."));
        if (expiresOn == null && FleetRules.EXPIRING_DOCUMENTS.contains(type)) {
            throw FleetApiException.unprocessable("EXPIRY_REQUIRED", "Enter the expiry date printed on the document.");
        }
        int updated = jdbc.update("UPDATE fleet_schema.rider_document SET status = 'VERIFIED', reason = NULL, expires_on = ?, reviewed_by = ?, "
            + "reviewed_by_name = ?, reviewed_at = now() WHERE id = ? AND rider_id = ? AND status = 'PENDING'",
            expiresOn, admin.id(), admin.name(), documentId, riderId);
        return reviewedDocument(updated, riderId, documentId);
    }

    /** Rejects a PENDING document of this rider in the caller's transaction, with the reason the rider reads (checked already). */
    public RiderDocument rejectNow(Admin admin, UUID riderId, UUID documentId, String reason) {
        int updated = jdbc.update("UPDATE fleet_schema.rider_document SET status = 'REJECTED', reason = ?, reviewed_by = ?, "
            + "reviewed_by_name = ?, reviewed_at = now() WHERE id = ? AND rider_id = ? AND status = 'PENDING'",
            reason, admin.id(), admin.name(), documentId, riderId);
        return reviewedDocument(updated, riderId, documentId);
    }

    /** The vehicle the rider's profile shows. The registration number is stored in full, answered and audited masked. */
    @Transactional
    public Object setVehicle(Admin admin, UUID key, UUID riderId, VehicleInput input) {
        String label = input == null || input.label() == null ? "" : input.label().trim();
        String registration = input == null || input.regNumber() == null ? "" : input.regNumber().replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
        if (label.length() < 2 || label.length() > 60) {
            throw FleetApiException.invalid("Enter the vehicle, like Honda Activa 6G.");
        }
        if (!registration.matches(VEHICLE_REGISTRATION)) {
            throw FleetApiException.invalid("Enter the registration number as on the RC, like TS09EA1234.");
        }
        return once(admin, key, "VEHICLE_SET", riderId + "\n" + label + "\n" + registration, () -> {
            if (jdbc.update("UPDATE fleet_schema.rider SET vehicle_label = ?, vehicle_reg_number = ?, updated_at = now() WHERE id = ?",
                label, registration, riderId) == 0) {
                throw riderNotFound();
            }
            RiderVehicle vehicle = new RiderVehicle(label, FleetRules.maskVehicle(registration));
            return new Done(vehicle, riderId, riderId.toString(), "Set the vehicle to " + label + " (" + vehicle.regNumberMasked() + ").");
        });
    }

    /** The banner riders see now, or null. */
    @Transactional(readOnly = true)
    public ZoneBanner banner() {
        return jdbc.query("SELECT tone, text, ends_at FROM fleet_schema.ops_banner WHERE starts_at <= now() AND ends_at > now() "
                + "ORDER BY starts_at DESC LIMIT 1", (row, n) -> new ZoneBanner(row.getString("tone"), row.getString("text"), instant(row, "ends_at")))
            .stream().findFirst().orElse(null);
    }

    /** Shows the banner on every rider's Home from now until until, replacing any earlier one. */
    @Transactional
    public Object setBanner(Admin admin, UUID key, ZoneBanner input) {
        if (input == null || !"info".equals(input.tone()) && !"warning".equals(input.tone())) {
            throw FleetApiException.invalid("Choose info or warning.");
        }
        String text = input.text() == null ? "" : input.text().trim();
        if (text.isEmpty() || text.length() > 160) {
            throw FleetApiException.invalid("Write the banner in 1 to 160 characters.");
        }
        if (input.until() == null || input.until().isBefore(Instant.now().plusSeconds(60))) {
            throw FleetApiException.invalid("Choose an end time at least a minute from now.");
        }
        ZoneBanner banner = new ZoneBanner(input.tone(), text, input.until().truncatedTo(ChronoUnit.MICROS));
        return once(admin, key, "BANNER_SET", write(banner), () -> {
            jdbc.update(END_BANNERS);
            jdbc.update("INSERT INTO fleet_schema.ops_banner (id, tone, text, starts_at, ends_at) VALUES (?, ?, ?, now(), ?)", UUID.randomUUID(),
                banner.tone(), banner.text(), Timestamp.from(banner.until()));
            return new Done(banner, null, "banner", "Showing a " + banner.tone() + " banner until " + banner.until() + ": " + text);
        });
    }

    /** Stops showing the banner; clearing when none shows changes nothing. */
    @Transactional
    public void clearBanner(Admin admin, UUID key) {
        once(admin, key, "BANNER_CLEARED", "", () -> new Done(null, null, "banner",
            jdbc.update(END_BANNERS) == 0 ? "Cleared the banner; none was showing." : "Cleared the banner."));
    }

    @Transactional
    public Object rejectDocument(Admin admin, UUID key, UUID riderId, UUID documentId, String reason) {
        String text = reason(reason);
        return once(admin, key, "DOCUMENT_REJECTED", riderId + "/" + documentId + "\n" + text, () -> {
            RiderDocument document = rejectNow(admin, riderId, documentId, text);
            return new Done(document, riderId, documentId.toString(), "Rejected the " + document.type() + ": " + text);
        });
    }

    @Transactional
    public Object approveDevice(Admin admin, UUID key, UUID riderId, UUID deviceId) {
        return once(admin, key, "DEVICE_APPROVED", riderId + "/" + deviceId, () -> {
            lockRider(riderId);
            String state = jdbc.queryForList("SELECT state FROM fleet_schema.rider_device WHERE id = ? AND rider_id = ? FOR UPDATE",
                String.class, deviceId, riderId).stream().findFirst()
                .orElseThrow(() -> FleetApiException.notFound("DEVICE_NOT_FOUND", "No such phone for this rider."));
            if (!"PENDING_APPROVAL".equals(state)) {
                throw FleetApiException.conflict("DEVICE_NOT_PENDING", "This phone is not waiting for approval.");
            }
            // The old phone goes first: one bound phone per rider (rider_device_one_bound).
            jdbc.update("UPDATE fleet_schema.rider_device SET state = 'REPLACED' WHERE rider_id = ? AND state = 'BOUND'", riderId);
            jdbc.update("UPDATE fleet_schema.rider_device SET state = 'BOUND', approved_by = ?, approved_by_name = ?, approved_at = now() "
                + "WHERE id = ?", admin.id(), admin.name(), deviceId);
            jdbc.update("UPDATE fleet_schema.rider_shift SET credential_revoked_at = now() WHERE rider_id = ? AND ended_at IS NULL "
                + "AND credential_revoked_at IS NULL", riderId);
            RiderDevice device = jdbc.queryForObject(DEVICE + "WHERE id = ?", (row, n) -> device(row), deviceId);
            return new Done(device, riderId, deviceId.toString(), "Approved a new phone (" + device.model() + "); the old phone is replaced.");
        });
    }

    @Transactional
    public Object setPayoutAccount(Admin admin, UUID key, UUID riderId, PayoutAccountInput input) {
        if (input == null || !Boolean.TRUE.equals(input.verifiedInPerson())) {
            throw FleetApiException.invalid("Tick that you saw the rider and their ID in person.");
        }
        String holder = input.holderName() == null ? "" : input.holderName().trim();
        if (holder.length() < 2 || holder.length() > 120) {
            throw FleetApiException.invalid("Enter the account holder's name.");
        }
        boolean upi = "UPI".equals(input.method());
        if (upi) {
            throw FleetApiException.unprocessable("UPI_NOT_AVAILABLE", BankOnboardingModels.UPI_NOT_AVAILABLE);
        }
        if (!FleetRules.validPayoutAccount(input.method(), input.upiId(), input.accountNumber(), input.ifsc())) {
            throw FleetApiException.invalid("A bank account needs its number and IFSC.");
        }
        if (!cipher.ready()) {
            throw new FleetApiException(503, "PAYOUT_ACCOUNT_STORAGE_UNAVAILABLE", "Encrypted storage for payout accounts is not ready.");
        }
        String account = upi ? input.upiId().toLowerCase(Locale.ROOT) : input.accountNumber();
        String ifsc = upi ? null : input.ifsc();
        String fingerprint = cipher.accountFingerprint(FleetRules.payoutAccountKey(input.method(), account, ifsc));
        // The hash of a request carries the keyed fingerprint, never the account number itself.
        String request = riderId + "\n" + input.method() + "\n" + fingerprint + "\n" + ifsc + "\n" + holder;
        return once(admin, key, "PAYOUT_ACCOUNT_SET", request, () -> {
            String kycName = lockRider(riderId).name();
            if (!FleetRules.sameName(holder, kycName)) {
                throw FleetApiException.unprocessable("HOLDER_NAME_MISMATCH", "The account holder's name differs from the rider's KYC name.");
            }
            if (Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM fleet_schema.rider_payout_account "
                + "WHERE fingerprint = ? AND rider_id <> ?)", Boolean.class, fingerprint, riderId))) {
                throw notUnique();
            }
            UUID id = UUID.randomUUID();
            String masked = upi ? FleetRules.maskUpi(account) : FleetRules.maskAccount(account);
            // BankDataCipher's chef-bank record: the rider is the owner, the UPI ID goes where the account number goes.
            String encrypted = cipher.encrypt(id, riderId,
                new BankOnboardingModels.Details(riderId, null, holder, null, null, account, ifsc));
            // An account the rider sent from the app is superseded by the one ops saw in person.
            jdbc.update("UPDATE fleet_schema.rider_payout_account SET state = 'REPLACED' WHERE rider_id = ? AND state IN ('ACTIVE', 'SUBMITTED')",
                riderId);
            try {
                jdbc.update("INSERT INTO fleet_schema.rider_payout_account (id, rider_id, method, encrypted_details, fingerprint, "
                    + "masked_account, ifsc, holder_name, verified_in_person, set_by, set_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, true, ?, ?)",
                    id, riderId, input.method(), encrypted, fingerprint, masked, ifsc, holder, admin.id(), admin.name());
            } catch (DuplicateKeyException exception) {
                throw notUnique();
            }
            PayoutAccount saved = jdbc.queryForObject("SELECT method, masked_account, ifsc, holder_name, set_by_name, set_at "
                + "FROM fleet_schema.rider_payout_account WHERE id = ?", (row, n) -> payoutAccount(row), id);
            return new Done(saved, riderId, id.toString(), "Set the payout account to " + input.method() + " " + masked
                + ", seen in person.");
        });
    }

    /**
     * The account a rider typed in the app at sign-up, checked by ops against the bank proof and the KYC name, becomes
     * the account payouts go to. Until then it is never paid.
     */
    @Transactional
    public Object confirmPayoutAccount(Admin admin, UUID key, UUID riderId) {
        return once(admin, key, "PAYOUT_ACCOUNT_CONFIRMED", riderId.toString(), () -> {
            Confirmed confirmed = confirmNow(admin, riderId);
            PayoutAccount saved = confirmed.account();
            return new Done(saved, riderId, confirmed.accountId().toString(), "Confirmed the payout account " + saved.method() + " "
                + saved.maskedAccount() + " the rider sent from the app.");
        });
    }

    /** The payout account confirmed, and its id (the audit's target). */
    public record Confirmed(UUID accountId, PayoutAccount account) {
    }

    /**
     * Makes the account the rider sent the one payouts go to, in the caller's transaction (the rider row locked).
     * 404 NO_SUBMITTED_PAYOUT_ACCOUNT, 422 HOLDER_NAME_MISMATCH, 409 PAYOUT_ACCOUNT_NOT_UNIQUE.
     */
    public Confirmed confirmNow(Admin admin, UUID riderId) {
        String kycName = lockRider(riderId).name();
        Map<String, Object> sent = jdbc.queryForList("SELECT id, fingerprint, holder_name FROM fleet_schema.rider_payout_account "
            + "WHERE rider_id = ? AND state = 'SUBMITTED'", riderId).stream().findFirst()
            .orElseThrow(() -> FleetApiException.notFound("NO_SUBMITTED_PAYOUT_ACCOUNT", "The rider has not sent a payout account to check."));
        if (!FleetRules.sameName((String) sent.get("holder_name"), kycName)) {
            throw FleetApiException.unprocessable("HOLDER_NAME_MISMATCH", "The account holder's name differs from the rider's KYC name.");
        }
        if (Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM fleet_schema.rider_payout_account "
            + "WHERE fingerprint = ? AND rider_id <> ? AND state = 'ACTIVE')", Boolean.class, sent.get("fingerprint"), riderId))) {
            throw notUnique();
        }
        UUID id = (UUID) sent.get("id");
        jdbc.update("UPDATE fleet_schema.rider_payout_account SET state = 'REPLACED' WHERE rider_id = ? AND state = 'ACTIVE'", riderId);
        jdbc.update("UPDATE fleet_schema.rider_payout_account SET state = 'ACTIVE', set_by = ?, set_by_name = ?, set_at = now() WHERE id = ?",
            admin.id(), admin.name(), id);
        return new Confirmed(id, jdbc.queryForObject("SELECT method, masked_account, ifsc, holder_name, set_by_name, set_at "
            + "FROM fleet_schema.rider_payout_account WHERE id = ?", (row, n) -> payoutAccount(row), id));
    }

    @Transactional
    public Object createStatusEvent(Admin admin, UUID key, UUID riderId, StatusEventInput input) {
        if (input == null || !KINDS.contains(input.kind())) {
            throw FleetApiException.invalid("Choose SAFETY_PAUSE, NOTICE, RESTORE or DEACTIVATE.");
        }
        String reason = reason(input.reason());
        String evidence = input.evidenceSummary() == null ? "" : input.evidenceSummary().trim();
        if (evidence.length() < 3 || evidence.length() > 2000) {
            throw FleetApiException.invalid("Summarise the evidence in 3 to 2,000 characters.");
        }
        if (input.appealPhone() != null && !input.appealPhone().matches("^\\+91[0-9]{10}$")) {
            throw FleetApiException.invalid("Enter the appeal phone as +91 and 10 digits.");
        }
        return once(admin, key, "STATUS_" + input.kind(), riderId + "\n" + write(input), () -> {
            String before = lockRider(riderId).status();
            StatusEvent event = recordStatusEvent(admin, riderId, input.kind(), reason, evidence, input.deadline(), input.reviewBy(),
                input.appealPhone());
            return new Done(event, riderId, event.eventId().toString(),
                input.kind() + " (" + before + " to " + event.statusAfter() + "): " + reason);
        });
    }

    /**
     * Applies one status event in the caller's transaction, with the rider row locked: the due-process rules of
     * FleetRules.statusAfter, the event row, the new status, then the RIDER role. The remote role change comes last, so its
     * failure rolls the whole decision back. reason and evidence are already checked.
     */
    public StatusEvent recordStatusEvent(Admin admin, UUID riderId, String kind, String reason, String evidence, Instant deadlineInput,
                                         Instant reviewByInput, String appealPhone) {
        LockedRider rider = lockRider(riderId);
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        String after = FleetRules.statusAfter(kind, rider.status(), deadlineInput, reviewByInput, appealPhone, openNoticeDeadline(riderId), now);
        boolean activates = "ACTIVE".equals(after) && !"ACTIVE".equals(rider.status());
        if (activates && rider.identityId() == null) {
            throw FleetApiException.conflict("INVALID_STATUS_TRANSITION", "The rider must sign in to the app once before activation.");
        }
        Instant deadline = "NOTICE".equals(kind) ? deadlineInput : null;
        Instant reviewBy = "SAFETY_PAUSE".equals(kind) ? reviewByInput : null;
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO fleet_schema.rider_status_event (id, rider_id, kind, reason, evidence_summary, deadline, review_by, "
            + "appeal_phone, approver_id, approver_name, status_before, status_after, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            id, riderId, kind, reason, evidence, timestamp(deadline), timestamp(reviewBy), appealPhone,
            admin.id(), admin.name(), rider.status(), after, Timestamp.from(now));
        if (!after.equals(rider.status())) {
            jdbc.update("UPDATE fleet_schema.rider SET status = ?, updated_at = now() WHERE id = ?", after, riderId);
            if (engineFeed != null) {
                engineFeed.refresh(riderId); // a paused or deactivated rider leaves the engine's ranking at once
            }
        }
        if (activates) {
            roles.grant(rider.identityId(), riderId);
        } else if ("DEACTIVATED".equals(after) && rider.identityId() != null) {
            roles.revoke(rider.identityId(), riderId);
        }
        return new StatusEvent(id, kind, reason, evidence, deadline, reviewBy, appealPhone, admin.name(), now, after);
    }

    @Transactional(readOnly = true)
    public SelfieQueue selfieReviews(String state) {
        if (!SELFIE_STATES.contains(state)) {
            throw FleetApiException.invalid("Choose PENDING, APPROVED or REJECTED.");
        }
        return new SelfieQueue(jdbc.query(SELFIE + "WHERE s.selfie_blob IS NOT NULL AND s.selfie_state = ? ORDER BY s.started_at, s.id "
            + "LIMIT 200", (row, n) -> selfie(row), state));
    }

    @Transactional
    public FileContent selfie(Admin admin, UUID shiftId) {
        Map<String, Object> row = jdbc.queryForList("SELECT rider_id, selfie_blob, selfie_size_bytes FROM fleet_schema.rider_shift "
            + "WHERE id = ? AND selfie_blob IS NOT NULL", shiftId).stream().findFirst()
            .orElseThrow(() -> FleetApiException.notFound("SELFIE_NOT_FOUND", "No selfie for this shift."));
        byte[] bytes = storage.download((String) row.get("selfie_blob"), "image/jpeg", ((Number) row.get("selfie_size_bytes")).longValue());
        audit(admin, "SELFIE_VIEWED", (UUID) row.get("rider_id"), shiftId.toString(), "Viewed the go-online selfie.", null, null, null);
        return new FileContent("image/jpeg", bytes);
    }

    @Transactional
    public Object reviewSelfie(Admin admin, UUID key, UUID shiftId, boolean approve, String reason) {
        String text = approve ? null : reason(reason);
        String action = approve ? "SELFIE_APPROVED" : "SELFIE_REJECTED";
        return once(admin, key, action, shiftId + "\n" + text, () -> {
            // Records the review only: it never ends the shift or blocks the rider.
            int updated = jdbc.update("UPDATE fleet_schema.rider_shift SET selfie_state = ?, selfie_reason = ?, selfie_reviewed_by = ?, "
                + "selfie_reviewed_by_name = ?, selfie_reviewed_at = now() WHERE id = ? AND selfie_blob IS NOT NULL AND selfie_state = 'PENDING'",
                approve ? "APPROVED" : "REJECTED", text, admin.id(), admin.name(), shiftId);
            List<SelfieReview> found = jdbc.query(SELFIE + "WHERE s.id = ? AND s.selfie_blob IS NOT NULL", (row, n) -> selfie(row), shiftId);
            if (found.isEmpty()) {
                throw FleetApiException.notFound("SELFIE_NOT_FOUND", "No selfie for this shift.");
            }
            if (updated == 0) {
                throw FleetApiException.conflict("SELFIE_NOT_PENDING", "This selfie was already reviewed.");
            }
            SelfieReview review = found.get(0);
            return new Done(review, review.riderId(), shiftId.toString(), approve ? "Approved the go-online selfie."
                : "Rejected the go-online selfie: " + text);
        });
    }

    @Transactional(readOnly = true)
    public AuditPage audit(UUID riderId, String cursor) {
        StringBuilder where = new StringBuilder(" WHERE true");
        List<Object> args = new ArrayList<>();
        if (riderId != null) {
            where.append(" AND rider_id = ?");
            args.add(riderId);
        }
        Cursor after = Cursor.parse(cursor);
        if (after != null) {
            where.append(" AND (at, id) < (?, ?)");
            args.add(Timestamp.from(after.at()));
            args.add(after.id());
        }
        List<AuditEntry> entries = jdbc.query("SELECT id, at, actor_name, action, rider_id, target_id, summary FROM fleet_schema.admin_audit"
            + where + " ORDER BY at DESC, id DESC LIMIT " + (AUDIT_PAGE + 1),
            (row, n) -> new AuditEntry(row.getObject("id", UUID.class), instant(row, "at"), row.getString("actor_name"),
                row.getString("action"), row.getObject("rider_id", UUID.class), row.getString("target_id"), row.getString("summary")),
            args.toArray());
        String next = null;
        if (entries.size() > AUDIT_PAGE) {
            entries = entries.subList(0, AUDIT_PAGE);
            next = new Cursor(entries.get(AUDIT_PAGE - 1).at(), entries.get(AUDIT_PAGE - 1).entryId()).encode();
        }
        return new AuditPage(entries, next);
    }

    /** Records a read or an action without an Idempotency-Key. */
    public void audit(Admin admin, String action, UUID riderId, String targetId, String summary) {
        audit(admin, action, riderId, targetId, summary, null, null, null);
    }

    /** Runs work once per admin and Idempotency-Key, audited in the caller's transaction; a replay returns the first response. */
    public Object once(Admin admin, UUID key, String action, String request, Supplier<Done> work) {
        String hash = sha256(action + "\n" + request);
        List<Map<String, Object>> previous = jdbc.queryForList("SELECT request_hash, response_body FROM fleet_schema.admin_audit "
            + "WHERE actor_id = ? AND idem_key = ?", admin.id(), key);
        if (!previous.isEmpty()) {
            if (!hash.equals(previous.get(0).get("request_hash"))) {
                throw reused();
            }
            try {
                return json.readTree((String) previous.get(0).get("response_body"));
            } catch (JsonProcessingException exception) {
                throw new IllegalStateException("Stored fleet admin response is unreadable", exception);
            }
        }
        Done done = work.get();
        try {
            audit(admin, action, done.riderId(), done.targetId(), done.summary(), key, hash, json.writeValueAsString(done.body()));
        } catch (DuplicateKeyException exception) {
            throw reused(); // the same key was saved by a parallel request; this one rolls back
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Fleet admin response could not be stored", exception);
        }
        return done.body();
    }

    private void audit(Admin admin, String action, UUID riderId, String targetId, String summary, UUID key, String hash, String body) {
        jdbc.update("INSERT INTO fleet_schema.admin_audit (id, actor_id, actor_name, action, rider_id, target_id, summary, idem_key, "
            + "request_hash, response_body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", UUID.randomUUID(), admin.id(), admin.name(), action,
            riderId, targetId, summary.length() > 1000 ? summary.substring(0, 1000) : summary, key, hash, body);
    }

    private Instant openNoticeDeadline(UUID riderId) {
        return jdbc.query(FleetRules.OPEN_NOTICE_SQL, (row, n) -> instant(row, "deadline"), riderId).stream().findFirst()
            .orElse(null);
    }

    private LockedRider lockRider(UUID riderId) {
        return jdbc.query("SELECT name, status, identity_id FROM fleet_schema.rider WHERE id = ? FOR UPDATE",
            (row, n) -> new LockedRider(row.getString("name"), row.getString("status"), row.getObject("identity_id", UUID.class)), riderId)
            .stream().findFirst().orElseThrow(FleetAdminService::riderNotFound);
    }

    private RiderHeader header(UUID riderId) {
        return jdbc.query("SELECT * FROM (" + SUMMARY + ") s WHERE s.id = ?", (row, n) -> {
            RiderSummary summary = summary(row);
            String vehicle = row.getString("vehicle_reg_number");
            return new RiderHeader(summary.riderId(), summary.name(), summary.phoneMasked(), summary.status(), summary.pendingDocuments(),
                summary.pendingDevice(), summary.createdAt(), summary.name(), row.getString("language"),
                vehicle == null ? null : FleetRules.maskVehicle(vehicle), summary.stage(), summary.missingDocuments(),
                summary.documentsToFix(), summary.payoutAccountSent(), summary.readySince(), row.getString("vehicle_kind"),
                row.getString("vehicle_label"));
        }, riderId).stream().findFirst().orElseThrow(FleetAdminService::riderNotFound);
    }

    private RiderDocument reviewedDocument(int updated, UUID riderId, UUID documentId) {
        RiderDocument document = jdbc.query(DOCUMENT + "WHERE id = ? AND rider_id = ?", (row, n) -> document(row), documentId, riderId)
            .stream().findFirst().orElseThrow(() -> FleetApiException.notFound("DOCUMENT_NOT_FOUND", "No such document for this rider."));
        if (updated == 0) {
            throw FleetApiException.conflict("DOCUMENT_NOT_PENDING", "This document was already reviewed.");
        }
        return document;
    }

    private static RiderSummary summary(ResultSet row) throws SQLException {
        return new RiderSummary(row.getObject("id", UUID.class), row.getString("name"), FleetRules.maskPhone(row.getString("phone")),
            row.getString("status"), row.getInt("pending_documents"), row.getBoolean("pending_device"), instant(row, "created_at"),
            row.getString("stage"), row.getInt("missing"), row.getInt("to_fix"), row.getBoolean("payout_sent"), instant(row, "ready_since"));
    }

    private static RiderDocument document(ResultSet row) throws SQLException {
        return new RiderDocument(row.getObject("id", UUID.class), row.getString("type"), row.getString("status"),
            row.getObject("expires_on", LocalDate.class), row.getString("reason"), row.getString("reviewed_by_name"),
            instant(row, "reviewed_at"), instant(row, "uploaded_at"));
    }

    private static RiderDevice device(ResultSet row) throws SQLException {
        return new RiderDevice(row.getObject("id", UUID.class), row.getString("model"), row.getString("app_version"), row.getString("state"),
            instant(row, "first_seen_at"), row.getString("approved_by_name"), instant(row, "approved_at"));
    }

    private static PayoutAccount payoutAccount(ResultSet row) throws SQLException {
        return new PayoutAccount(row.getString("method"), row.getString("masked_account"), row.getString("ifsc"),
            row.getString("holder_name"), row.getString("set_by_name"), instant(row, "set_at"));
    }

    private static StatusEvent statusEvent(ResultSet row) throws SQLException {
        return new StatusEvent(row.getObject("id", UUID.class), row.getString("kind"), row.getString("reason"),
            row.getString("evidence_summary"), instant(row, "deadline"), instant(row, "review_by"), row.getString("appeal_phone"),
            row.getString("approver_name"), instant(row, "created_at"), row.getString("status_after"));
    }

    private static SelfieReview selfie(ResultSet row) throws SQLException {
        return new SelfieReview(row.getObject("id", UUID.class), row.getObject("rider_id", UUID.class), row.getString("name"),
            instant(row, "started_at"), row.getString("selfie_state"), row.getString("selfie_reason"),
            row.getString("selfie_reviewed_by_name"), instant(row, "selfie_reviewed_at"), row.getObject("reference_photo_id", UUID.class));
    }

    static Instant instant(ResultSet row, String column) throws SQLException {
        Timestamp value = row.getTimestamp(column);
        return value == null ? null : value.toInstant();
    }

    private static Timestamp timestamp(Instant value) {
        return value == null ? null : Timestamp.from(value);
    }

    public static String reason(String reason) {
        String text = reason == null ? "" : reason.trim();
        if (text.length() < 3 || text.length() > 1000) {
            throw FleetApiException.invalid("Write a reason of 3 to 1,000 characters.");
        }
        return text;
    }

    String write(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw FleetApiException.invalid("Check the details and try again.");
        }
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private static FleetApiException riderNotFound() {
        return FleetApiException.notFound("RIDER_NOT_FOUND", "No such rider.");
    }

    private static FleetApiException notUnique() {
        return FleetApiException.conflict("PAYOUT_ACCOUNT_NOT_UNIQUE", "This UPI ID or bank account belongs to another rider.");
    }

    private static FleetApiException reused() {
        return FleetApiException.conflict("IDEMPOTENCY_KEY_REUSED", "This action was already sent with different details. Reload the page.");
    }

    public record Done(Object body, UUID riderId, String targetId, String summary) {
    }

    private record LockedRider(String name, String status, UUID identityId) {
    }

    /** Opaque page cursor: the last row's time and id. */
    public record Cursor(Instant at, UUID id) {
        public String encode() {
            return Base64.getUrlEncoder().withoutPadding().encodeToString((at + "|" + id).getBytes(StandardCharsets.UTF_8));
        }

        public static Cursor parse(String value) {
            if (value == null || value.isBlank()) {
                return null;
            }
            try {
                String[] parts = new String(Base64.getUrlDecoder().decode(value), StandardCharsets.UTF_8).split("\\|", 2);
                return new Cursor(Instant.parse(parts[0]), UUID.fromString(parts[1]));
            } catch (RuntimeException exception) {
                throw FleetApiException.invalid("This page link is not valid. Start again from the first page.");
            }
        }
    }
}
