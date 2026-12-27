package in.craves.userchef.fssaidesk;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.craves.userchef.exception.ApiException;
import in.craves.userchef.onboarding.ChefOnboardingDtos.AdminDraft;
import in.craves.userchef.onboarding.ChefOnboardingDtos.Details;
import in.craves.userchef.onboarding.ChefOnboardingDtos.ReviewAction;
import in.craves.userchef.onboarding.ChefOnboardingService;
import in.craves.userchef.security.CurrentUser;
import in.craves.userchef.service.BlobDocumentStorageService;
import in.craves.userchef.service.BlobDocumentStorageService.StoredDocument;
import in.craves.userchef.service.BlobDocumentStorageService.StoredDocumentBytes;
import in.craves.userchef.service.ChefApplicationService;
import in.craves.userchef.service.ChefDocumentReviewService;
import in.craves.userchef.web.ApiDtos.KycDocumentResponse;
import in.craves.userchef.web.ApiDtos.KycDocumentType;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/**
 * The FSSAI desk (craves.in/fssai): Craves' licence partner sees every chef, downloads what the chef gave to apply for
 * the licence, uploads the certificate and marks the chef completed.
 *
 * <p>Owner decision, 25 Dec 2026: an agent's "Mark completed" needs no further Craves check. So inside this class
 * the agent acts with Chef-review rights; the existing review services still record the agent as the reviewer.
 */
@Service
public class FssaiDeskService {
    private static final String EVIDENCE = "FSSAI certificate checked at the Craves FSSAI desk";

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final ChefOnboardingService onboarding;
    private final ChefApplicationService applications;
    private final ChefDocumentReviewService documentReview;
    private final BlobDocumentStorageService storage;
    private final TransactionTemplate tx;
    /** A chef page asks for each photo separately: the files of a chef just opened are served without loading the whole list again. */
    private final java.util.Map<UUID, java.util.Map.Entry<Instant, ChefDetails>> opened = new java.util.concurrent.ConcurrentHashMap<>();

    /** `status`: REGISTRATION (not submitted), FSSAI_MISSING, FSSAI_TO_VERIFY or COMPLETED. `step`: where an unsubmitted chef stopped. */
    public record Chef(UUID identityId, UUID applicationId, String firstName, String lastName, String phoneNumber, String email,
        String kitchenName, String city, String status, String step, String fssaiNumber, Instant startedAt, Instant lastActivityAt,
        Instant completedAt, boolean ready) {}
    /** `fileName` is the name the file downloads with: the chef's name, then what it is. */
    public record Document(UUID id, String type, String fileName, String contentType, String status) {}
    /** `blockedBy` says why "Mark completed" is not possible yet; null when it is, or when the chef is completed. */
    public record ChefDetails(Chef chef, Details details, List<Document> documents, String blockedBy) {}
    public record Download(String fileName, String contentType, byte[] bytes) {}

    public FssaiDeskService(JdbcTemplate jdbc, ObjectMapper json, ChefOnboardingService onboarding, ChefApplicationService applications,
        ChefDocumentReviewService documentReview, BlobDocumentStorageService storage, PlatformTransactionManager transactions) {
        this.jdbc = jdbc;
        this.json = json;
        this.onboarding = onboarding;
        this.applications = applications;
        this.documentReview = documentReview;
        this.storage = storage;
        this.tx = new TransactionTemplate(transactions);
    }

    public List<Chef> chefs(CurrentUser user) {
        requireDesk(user);
        List<Chef> all = new ArrayList<>();
        for (AdminDraft row : onboarding.notApproved()) {
            var a = row.applicant();
            String fssai = row.details() == null ? null : row.details().fssaiNumber();
            // "waiting" is the only step of a submitted application (ChefOnboardingPolicy.resume).
            String status = !"waiting".equals(a.step()) ? "REGISTRATION" : fssai == null ? "FSSAI_MISSING" : "FSSAI_TO_VERIFY";
            all.add(new Chef(a.identityId(), a.applicationId(), a.firstName(), a.lastName(), a.phoneNumber(), a.email(), a.kitchenName(),
                a.city(), status, a.step(), fssai, a.startedAt(), a.lastActivityAt(), null, false));
        }
        // shortcut: newest 2000 approved chefs; add paging when Craves has more.
        all.addAll(jdbc.query("""
            SELECT a.id, a.identity_id, a.first_name, a.last_name, a.phone_number, a.email, a.city, a.created_at, a.updated_at, a.reviewed_at,
                   d.details->>'kitchenName' AS kitchen, d.details->>'fssaiNumber' AS fssai, d.fssai_reviewed_number, d.fssai_reviewed_at,
                   d.updated_at AS draft_updated_at
              FROM chef_application a LEFT JOIN chef_onboarding_draft d ON d.application_id = a.id
             WHERE a.status = 'APPROVED' AND a.erased_at IS NULL
             ORDER BY a.updated_at DESC LIMIT 2000
            """, (rs, row) -> {
                String fssai = rs.getString("fssai");
                boolean verified = fssai != null && fssai.equals(rs.getString("fssai_reviewed_number"));
                Instant approved = instant(rs.getTimestamp("reviewed_at")), fssaiAt = instant(rs.getTimestamp("fssai_reviewed_at"));
                Instant active = instant(rs.getTimestamp("draft_updated_at"));
                return new Chef(rs.getObject("identity_id", UUID.class), rs.getObject("id", UUID.class), rs.getString("first_name"),
                    rs.getString("last_name"), rs.getString("phone_number"), rs.getString("email"), rs.getString("kitchen"), rs.getString("city"),
                    verified ? "COMPLETED" : fssai == null ? "FSSAI_MISSING" : "FSSAI_TO_VERIFY", "approved", fssai,
                    instant(rs.getTimestamp("created_at")), active != null ? active : instant(rs.getTimestamp("updated_at")),
                    !verified ? null : approved != null && fssaiAt != null && approved.isAfter(fssaiAt) ? approved : fssaiAt, false);
            }));
        var ready = new java.util.HashSet<>(jdbc.queryForList("SELECT identity_id FROM fssai_desk_ready", UUID.class));
        return all.stream().map(c -> !ready.contains(c.identityId()) ? c : new Chef(c.identityId(), c.applicationId(), c.firstName(), c.lastName(),
            c.phoneNumber(), c.email(), c.kitchenName(), c.city(), c.status(), c.step(), c.fssaiNumber(), c.startedAt(), c.lastActivityAt(),
            c.completedAt(), true)).toList();
    }

    /** The star in the list: an agent marks a chef as ready to start the licence application, or takes the mark off. Every agent sees it. */
    public boolean ready(CurrentUser user, UUID identityId, boolean on) {
        requireDesk(user);
        if (on) jdbc.update("INSERT INTO fssai_desk_ready (identity_id, marked_by) VALUES (?, ?) ON CONFLICT DO NOTHING", identityId, user.identityId());
        else jdbc.update("DELETE FROM fssai_desk_ready WHERE identity_id = ?", identityId);
        opened.remove(identityId);
        return on;
    }

    public ChefDetails chef(CurrentUser user, UUID identityId) {
        Chef chef = chefs(user).stream().filter(c -> c.identityId().equals(identityId)).findFirst()
            .orElseThrow(() -> ApiException.notFound("DESK_CHEF_NOT_FOUND", "This chef was not found."));
        Details details = details(identityId);
        List<Document> documents = chef.applicationId() == null ? List.of()
            : applications.listApplicationEvidence(chef.applicationId()).stream().map(d -> document(chef, d)).toList();
        ChefDetails found = new ChefDetails(chef, details, documents, "COMPLETED".equals(chef.status()) ? null : blockedBy(chef));
        opened.put(identityId, java.util.Map.entry(Instant.now(), found));
        return found;
    }

    public Download document(CurrentUser user, UUID identityId, UUID documentId) {
        requireDesk(user);
        var recent = opened.get(identityId);
        ChefDetails found = recent != null && recent.getKey().isAfter(Instant.now().minusSeconds(120)) ? recent.getValue() : chef(user, identityId);
        Document document = found.documents().stream().filter(d -> d.id().equals(documentId)).findFirst()
            .orElseThrow(() -> ApiException.notFound("DESK_DOCUMENT_NOT_FOUND", "This file was not found."));
        StoredDocumentBytes stored = documentReview.download(reviewer(user), found.chef().applicationId(), documentId);
        return new Download(document.fileName(), stored.contentType(), stored.bytes());
    }

    /** One zip that opens as a folder named after the chef: every file, and the details as a CSV. */
    public Download folder(CurrentUser user, UUID identityId) {
        ChefDetails found = chef(user, identityId);
        String base = baseName(found.chef());
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        // shortcut: built in memory, since a chef has at most about eight files of a few MB; stream it if uploads grow.
        try (ZipOutputStream zip = new ZipOutputStream(bytes, StandardCharsets.UTF_8)) {
            for (Document document : found.documents()) {
                zip.putNextEntry(new ZipEntry(base + "/" + document.fileName()));
                zip.write(documentReview.download(reviewer(user), found.chef().applicationId(), document.id()).bytes());
                zip.closeEntry();
            }
            zip.putNextEntry(new ZipEntry(base + "/" + base + "_details.csv"));
            // The byte-order mark makes Excel open Telugu and other non-English text correctly.
            zip.write(("\uFEFF" + detailsCsv(found)).getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        } catch (IOException impossible) {
            throw new IllegalStateException(impossible);
        }
        return new Download(base + ".zip", "application/zip", bytes.toByteArray());
    }

    /** The certificate the agent received for the chef. It replaces an earlier upload that is not approved yet. */
    public ChefDetails uploadCertificate(CurrentUser user, UUID identityId, MultipartFile file) {
        // The list asks Auth for missing phone numbers, so it is read before the transaction, not inside it.
        Chef chef = chef(user, identityId).chef();
        if (chef.applicationId() == null) {
            throw ApiException.conflict("DESK_REGISTRATION_INCOMPLETE", "This chef has not saved their kitchen details yet, so a certificate cannot be added.");
        }
        tx.executeWithoutResult(status -> storeCertificate(chef, identityId, file));
        return chef(user, identityId);
    }

    private void storeCertificate(Chef chef, UUID identityId, MultipartFile file) {
        jdbc.query("SELECT id FROM chef_application WHERE id=? FOR UPDATE", (rs, row) -> rs.getObject(1, UUID.class), chef.applicationId());
        applications.requireNotErased(chef.applicationId());
        var existing = jdbc.query("SELECT id, status, removed_at IS NULL AS present FROM chef_kyc_document WHERE application_id=? AND document_type='FSSAI_LICENSE'",
            (rs, row) -> new Object[] {rs.getObject(1, UUID.class), rs.getString(2), rs.getBoolean(3)}, chef.applicationId());
        if (!existing.isEmpty() && "APPROVED".equals(existing.getFirst()[1]) && (Boolean) existing.getFirst()[2]) {
            throw ApiException.conflict("DESK_CERTIFICATE_APPROVED", "This chef's FSSAI certificate is already approved.");
        }
        StoredDocument stored = storage.uploadKycDocument(identityId, KycDocumentType.FSSAI_LICENSE, file);
        if (existing.isEmpty()) {
            jdbc.update("INSERT INTO chef_kyc_document (id, application_id, identity_id, document_type, original_file_name, blob_container, blob_name, "
                + "content_type, file_size_bytes, status, created_at, updated_at) VALUES (?, ?, ?, 'FSSAI_LICENSE', ?, ?, ?, ?, ?, 'UPLOADED', now(), now())",
                UUID.randomUUID(), chef.applicationId(), identityId, stored.originalFileName(), stored.container(), stored.blobName(),
                stored.contentType(), stored.fileSizeBytes());
        } else {
            UUID id = (UUID) existing.getFirst()[0];
            jdbc.update("INSERT INTO chef_onboarding_document_history(id,document_id,identity_id,action,snapshot) "
                + "SELECT ?,id,identity_id,'REPLACED',to_jsonb(d) FROM chef_kyc_document d WHERE id=?", UUID.randomUUID(), id);
            jdbc.update("UPDATE chef_kyc_document SET original_file_name=?, blob_container=?, blob_name=?, content_type=?, file_size_bytes=?, "
                + "removed_at=NULL, status='UPLOADED', review_reason=NULL, reviewed_by_identity_id=NULL, reviewed_at=NULL, updated_at=now() WHERE id=?",
                stored.originalFileName(), stored.container(), stored.blobName(), stored.contentType(), stored.fileSizeBytes(), id);
        }
    }

    /**
     * Saves and verifies the FSSAI number, approves the uploads and the application, and tells the chef. Safe to
     * repeat: each part is skipped when it is already done.
     */
    public ChefDetails complete(CurrentUser user, UUID identityId, String fssaiNumber) {
        if (fssaiNumber == null || !fssaiNumber.matches("[0-9]{14}")) {
            throw ApiException.badRequest("DESK_FSSAI_NUMBER_INVALID", "Enter the 14-digit FSSAI number from the certificate.");
        }
        Chef chef = chef(user, identityId).chef();
        String blocked = blockedBy(chef);
        if (blocked != null) throw ApiException.conflict("DESK_REGISTRATION_INCOMPLETE", blocked);
        tx.executeWithoutResult(status -> complete(user, chef, fssaiNumber));
        return chef(user, identityId);
    }

    private void complete(CurrentUser user, Chef chef, String fssaiNumber) {
        UUID applicationId = chef.applicationId(), identityId = chef.identityId();
        CurrentUser reviewer = reviewer(user);
        jdbc.query("SELECT id FROM chef_application WHERE id=? FOR UPDATE", (rs, row) -> rs.getObject(1, UUID.class), applicationId);
        var drafts = jdbc.query("SELECT details->>'fssaiNumber', fssai_reviewed_number, version FROM chef_onboarding_draft WHERE identity_id=? AND submitted FOR UPDATE",
            (rs, row) -> new Object[] {rs.getString(1), rs.getString(2), rs.getLong(3)}, identityId);
        if (drafts.isEmpty()) throw ApiException.conflict("DESK_REGISTRATION_INCOMPLETE", blockedBy(new Chef(identityId, null, null, null, null, null, null, null, "REGISTRATION", null, null, null, null, null, false)));
        Object[] draft = drafts.getFirst();
        long version = (Long) draft[2];
        if (!fssaiNumber.equals(draft[0])) {
            jdbc.update("UPDATE chef_onboarding_draft SET details=jsonb_set(details,'{fssaiNumber}',to_jsonb(?::text)),version=version+1,updated_at=now() WHERE identity_id=?",
                fssaiNumber, identityId);
            jdbc.update("INSERT INTO chef_onboarding_action_audit(id,identity_id,actor_id,action,version,reason,snapshot) "
                + "SELECT ?,identity_id,?,'FSSAI_ADDED',version,?,details FROM chef_onboarding_draft WHERE identity_id=?",
                UUID.randomUUID(), user.identityId(), "Entered at the FSSAI desk from the certificate", identityId);
            version++;
        }
        if (!fssaiNumber.equals(draft[1]) || !fssaiNumber.equals(draft[0])) {
            onboarding.reviewAction(reviewer, applicationId, new ReviewAction(version, "VERIFY_FSSAI", EVIDENCE, fssaiNumber, null));
        }
        for (KycDocumentResponse document : applications.listApplicationEvidence(applicationId)) {
            if ("UPLOADED".equals(document.status())) documentReview.approve(reviewer, applicationId, document.id());
        }
        // A rejected upload is left alone: approval then refuses, and the agent sees why.
        if (!"approved".equals(chef.step())) applications.approve(reviewer, applicationId);
        // Same outbox as the FSSAI-verified notice; the key sends it once per application.
        jdbc.update("INSERT INTO notification_outbox(event_key,event_type,aggregate_type,aggregate_id,user_identity_id,user_role,channel,template_code,title,body,target_type,target_id,payload) "
            + "VALUES (?,'CHEF_KITCHEN_READY','CHEF_APPLICATION',?,?,'CHEF','IN_APP','CHEF_KITCHEN_READY_IN_APP','Your kitchen is ready to go live',"
            + "'Your registration is complete. Add your menu items and start taking orders.','CHEF_APPLICATION',?,jsonb_build_object('applicationId',?::text)) ON CONFLICT (event_key) DO NOTHING",
            "chef-kitchen-ready-" + applicationId, applicationId, identityId, applicationId, applicationId.toString());
    }

    /** Why this chef cannot be completed yet, in words for the agent; null when they can. */
    private static String blockedBy(Chef chef) {
        if (chef.applicationId() == null || "REGISTRATION".equals(chef.status())) {
            return "This chef has not finished and submitted their registration yet. Ask them to complete it in the Craves app, then mark them completed.";
        }
        return null;
    }

    private Details details(UUID identityId) {
        List<String> rows = jdbc.queryForList("SELECT details::text FROM chef_onboarding_draft WHERE identity_id=?", String.class, identityId);
        if (rows.isEmpty() || rows.getFirst() == null) return null;
        try {
            return json.readValue(rows.getFirst(), Details.class);
        } catch (IOException unreadable) {
            return null;
        }
    }

    private static Document document(Chef chef, KycDocumentResponse d) {
        return new Document(d.id(), d.documentType().name(), baseName(chef) + "_" + kind(d.documentType()) + extension(d.contentType(), d.originalFileName()),
            d.contentType(), d.status());
    }

    /** `Kavitha_Naidu`: letters, vowel signs and digits of any language; everything else becomes an underscore. */
    static String baseName(Chef chef) {
        String name = (Objects.toString(chef.firstName(), "") + " " + Objects.toString(chef.lastName(), "")).trim()
            .replaceAll("[^\\p{L}\\p{M}\\p{N}]+", "_").replaceAll("^_+|_+$", "");
        return name.isEmpty() ? "chef" : name;
    }

    static String kind(KycDocumentType type) {
        String name = type.name();
        if (name.equals("APPLICANT_PHOTO")) return "chef_photo";
        if (name.equals("FSSAI_LICENSE")) return "fssai_certificate";
        if (name.equals("TAX_ID_CARD") || name.equals("PAN_CARD")) return "pan";
        if (name.endsWith("_FRONT")) return "id_proof_front";
        if (name.endsWith("_BACK")) return "id_proof_back";
        return name.toLowerCase(java.util.Locale.ROOT);
    }

    static String extension(String contentType, String originalFileName) {
        Map<String, String> known = Map.of("image/jpeg", ".jpg", "image/png", ".png", "image/webp", ".webp", "application/pdf", ".pdf");
        if (contentType != null && known.containsKey(contentType)) return known.get(contentType);
        int dot = originalFileName == null ? -1 : originalFileName.lastIndexOf('.');
        String tail = dot < 0 ? "" : originalFileName.substring(dot).toLowerCase(java.util.Locale.ROOT);
        return tail.matches("\\.[a-z0-9]{1,5}") ? tail : "";
    }

    private static String detailsCsv(ChefDetails found) {
        Chef chef = found.chef();
        Details d = found.details();
        Map<String, Object> rows = new LinkedHashMap<>();
        rows.put("First name", d != null && d.firstName() != null ? d.firstName() : chef.firstName());
        rows.put("Last name", d != null && d.lastName() != null ? d.lastName() : chef.lastName());
        rows.put("Phone", chef.phoneNumber());
        rows.put("Email", chef.email());
        if (d != null) {
            rows.put("Date of birth", d.dateOfBirth());
            rows.put("Preferred language", d.language());
            rows.put("Kitchen name", d.kitchenName());
            rows.put("About the kitchen", d.kitchenDescription());
            rows.put("Address line 1", d.addressLine1());
            rows.put("Address line 2", d.addressLine2());
            rows.put("Landmark", d.landmark());
            rows.put("City", d.city());
            rows.put("State", d.state());
            rows.put("PIN code", d.postalCode());
            rows.put("Latitude", d.latitude());
            rows.put("Longitude", d.longitude());
            rows.put("ID proof", d.proofKind());
            rows.put("Other government ID", d.otherGovernmentId());
            rows.put("FSSAI number", d.fssaiNumber());
        }
        StringBuilder csv = new StringBuilder("Detail,Value\r\n");
        rows.forEach((label, value) -> csv.append(cell(label)).append(',').append(cell(value)).append("\r\n"));
        return csv.toString();
    }

    /** Quoted, and a leading = + - @ made harmless so a spreadsheet never runs a saved value as a formula. */
    static String cell(Object value) {
        String text = Objects.toString(value, "");
        if (!text.isEmpty() && "=+-@\t\r".indexOf(text.charAt(0)) >= 0) text = "'" + text;
        return '"' + text.replace("\"", "\"\"") + '"';
    }

    private static Instant instant(java.sql.Timestamp value) {
        return value == null ? null : value.toInstant();
    }

    /** The agent, with Chef-review rights for the existing review services (see the class note). */
    private static CurrentUser reviewer(CurrentUser agent) {
        return new CurrentUser(agent.identityId(), agent.firebaseUid(), agent.phoneNumber(), List.of("CHEF_ADMIN"));
    }

    static void requireDesk(CurrentUser user) {
        if (user == null || user.identityId() == null || !user.hasAnyRole("FSSAI_ADMIN", "PLATFORM_ADMIN")) {
            throw ApiException.forbidden("FSSAI_DESK_ACCESS_REQUIRED", "FSSAI desk access is required.");
        }
    }
}
