package in.craves.userchef.onboarding;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import in.craves.userchef.web.ApiDtos.ChefApplicationResponse;
import in.craves.userchef.web.ApiDtos.KycDocumentResponse;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public final class ChefOnboardingDtos {
    private ChefOnboardingDtos() {}
    public enum ProofKind { AADHAAR, PAN, BANK_STATEMENT, OTHER_GOVERNMENT_ID }
    public record Details(
        String email, String firstName, String lastName, LocalDate dateOfBirth,
        String kitchenName, String kitchenDescription,
        String addressLine1, String addressLine2, String landmark, String city, String state,
        String postalCode, BigDecimal latitude, BigDecimal longitude,
        ProofKind proofKind, String otherGovernmentId, String fssaiNumber, String language,
        /** Other government ID only: false means the document has no back side. Null keeps the back side required. */
        Boolean proofHasBack,
        /** Set by the server only: true for a Chef who registered before the PAN card became compulsory. */
        Boolean panExempt
    ) {}
    public record SaveRequest(Long expectedVersion, Details details) {}
    public record State(
        boolean enabled, boolean legacy, long version, String resumeStep, boolean submitted,
        String phoneNumber, Details details, ChefApplicationResponse application,
        List<KycDocumentResponse> documents, List<String> requiredDocuments,
        String supportPhone, String supportEmail, ReviewProgress progress, boolean bankEnrollmentRequired,
        CallbackRequest callbackRequest
    ) {}
    /** The applicant's latest FSSAI callback request, so its status survives a reload. */
    public record CallbackRequest(String caseNumber, String status, Instant requestedAt) {}
    public record ReviewProgress(String status,String reason,String nextAction,boolean fssaiVerified,String termsVersion,List<String> sections) {}
    public record ReviewAction(Long expectedVersion,String action,String reason,String fssaiNumber,List<String> sections) {}
    public record HelpRequest(UUID requestKey, String message) {}
    public record Help(
        UUID id, String caseNumber, UUID supportCaseId, UUID identityId, Details details,
        String phoneNumber, String message, String status, Instant createdAt, UUID applicationId
    ) {}
    public record HelpPage(List<Help> items, String nextCursor) {}
    /** Someone who started the Chef application and has not submitted it, or was sent back for changes. */
    public record DraftApplicant(
        UUID identityId, String firstName, String lastName, String email, boolean emailVerified, String phoneNumber,
        String step, String reviewStatus, UUID applicationId, Instant startedAt, Instant lastActivityAt,
        String kitchenName, String city, String postalCode
    ) {}
    /**
     * A row of the admin list: the applicant, plus everything they saved (null when they only signed in) for the CSV export.
     * Kept out of DraftApplicant so the sign-up alert emails still cannot carry date of birth, address, FSSAI or ID details.
     * Unwrapped, so the list keeps its shape and only gains "details".
     */
    public record AdminDraft(@JsonUnwrapped DraftApplicant applicant, Details details) {}
    public record HelpStatusRequest(String status) {}
    public record ContentRequest(
        String language, String title, String kind, String body, String contentType, Long fileSizeBytes
    ) {}
    public record PublishRequest(Long expectedVersion, boolean published) {}
    public record Content(
        UUID id, String language, String title, String kind, String body, boolean published,
        boolean ready, long version, String contentType, Long fileSizeBytes, Instant createdAt
    ) {}
    public record UploadTicket(Content content, String uploadUrl, Instant expiresAt) {}
    public record Playback(String url, Instant expiresAt) {}
}

