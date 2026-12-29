package in.craves.userchef.onboarding;

import in.craves.userchef.exception.ApiException;
import in.craves.userchef.onboarding.ChefOnboardingDtos.Details;
import in.craves.userchef.onboarding.ChefOnboardingDtos.ProofKind;
import in.craves.userchef.web.ApiDtos.KycDocumentResponse;
import in.craves.userchef.web.ApiDtos.KycDocumentType;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.springframework.util.StringUtils;

public final class ChefOnboardingPolicy {
    private ChefOnboardingPolicy() {}
    public static final Set<String> LANGUAGES = Set.of(
        "en","as","bn","brx","doi","gu","hi","kn","ks","kok","mai","ml","mni",
        "mr","ne","or","pa","sa","sat","sd","ta","te","ur"
    );
    public static final int MINIMUM_AGE = 18;
    /** Sections a reviewer can ask the applicant to correct, in onboarding order. */
    public static final List<String> SECTIONS = List.of("personal","kitchen","documents","bank");
    public static Set<KycDocumentType> required(Details details) {
        return details == null ? required(null, null, false)
            : required(details.proofKind(), details.proofHasBack(), Boolean.TRUE.equals(details.panExempt()));
    }
    /** PAN card (TAX_ID_CARD) plus the selected second ID; a Chef registered before that rule needs only the selected proof. */
    public static Set<KycDocumentType> required(ProofKind proof, Boolean hasBack, boolean panExempt) {
        var types = new LinkedHashSet<KycDocumentType>();
        if (!panExempt) types.add(KycDocumentType.TAX_ID_CARD);
        types.add(KycDocumentType.SELECTED_PROOF_FRONT);
        if (proof == ProofKind.AADHAAR || proof == ProofKind.OTHER_GOVERNMENT_ID && !Boolean.FALSE.equals(hasBack))
            types.add(KycDocumentType.SELECTED_PROOF_BACK);
        types.add(KycDocumentType.KITCHEN_PHOTO_1);
        types.add(KycDocumentType.KITCHEN_PHOTO_2);
        return Set.copyOf(types);
    }
    /** The selected proof must be a government ID other than the PAN card, which is uploaded on its own. */
    public static boolean proofAllowed(Details d) {
        return Boolean.TRUE.equals(d.panExempt()) || d.proofKind() == ProofKind.AADHAAR ||
            d.proofKind() == ProofKind.OTHER_GOVERNMENT_ID &&
                (d.otherGovernmentId() == null || !d.otherGovernmentId().matches("(?i).*\\bpan\\b.*"));
    }
    public static boolean accepted(List<KycDocumentResponse> documents, KycDocumentType type) {
        return documents.stream().anyMatch(d -> d.documentType() == type &&
            ("UPLOADED".equals(d.status()) || "APPROVED".equals(d.status())));
    }
    public static boolean kitchenComplete(Details d) {
        return d != null && StringUtils.hasText(d.kitchenName()) &&
            StringUtils.hasText(d.addressLine1()) && StringUtils.hasText(d.city()) &&
            StringUtils.hasText(d.state()) && StringUtils.hasText(d.postalCode()) &&
            d.latitude() != null && d.longitude() != null;
    }
    public static String resume(Details d, List<KycDocumentResponse> docs, boolean submitted) {
        if (!personalComplete(d)) return "personal";
        if (!kitchenComplete(d)) return "kitchen";
        if (!accepted(docs, KycDocumentType.KITCHEN_PHOTO_1) ||
            !accepted(docs, KycDocumentType.KITCHEN_PHOTO_2)) return "kitchen-photos";
        // FSSAI is not asked at signup: the Chef adds it before a dish goes live (addFssaiAfterSubmit).
        if (d.proofKind() == null || !proofAllowed(d) || !required(d).stream().allMatch(t -> accepted(docs,t)))
            return "documents";
        return submitted ? "waiting" : "review";
    }
    public static void validate(Details d) {
        validateDraft(d);
        requiredText(d.firstName(),100); requiredText(d.lastName(),100); requiredText(d.email(),255);
        if (d.proofKind()==ProofKind.OTHER_GOVERNMENT_ID) requiredText(d.otherGovernmentId(),80);
        if (!personalComplete(d)) throw ApiException.badRequest("ONBOARDING_PERSONAL_INCOMPLETE","Complete your name, date of birth and email.");
    }
    public static boolean personalComplete(Details d) {
        return d!=null && StringUtils.hasText(d.firstName()) && StringUtils.hasText(d.lastName()) &&
            d.dateOfBirth()!=null && d.email()!=null && d.email().matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+");
    }
    public static void validateDraft(Details d) {
        if (d == null) throw ApiException.badRequest("ONBOARDING_DETAILS_REQUIRED","Complete your personal details.");
        optionalText(d.firstName(),100); optionalText(d.lastName(),100); optionalText(d.email(),255);
        if ((String.valueOf(d.firstName()==null?"":d.firstName()).trim()+" "+String.valueOf(d.lastName()==null?"":d.lastName()).trim()).trim().length()>120)
            throw ApiException.badRequest("ONBOARDING_NAME_TOO_LONG","Your full name must be 120 characters or fewer.");
        if (d.dateOfBirth() != null && (d.dateOfBirth().isAfter(LocalDate.now()) ||
            d.dateOfBirth().isBefore(LocalDate.of(1900,1,1))))
            throw ApiException.badRequest("DATE_OF_BIRTH_INVALID","Enter a valid date of birth.");
        if (d.dateOfBirth() != null && !adult(d.dateOfBirth(), LocalDate.now(ZoneId.of("Asia/Kolkata"))))
            throw ApiException.badRequest("APPLICANT_UNDER_18","You must be at least 18 years old to apply as a Craves home chef.");
        optionalText(d.kitchenName(),160); optionalText(d.kitchenDescription(),1000);
        optionalText(d.addressLine1(),255); optionalText(d.addressLine2(),255); optionalText(d.landmark(),255);
        optionalText(d.city(),80); optionalText(d.state(),80); optionalText(d.otherGovernmentId(),80);
        if (StringUtils.hasText(d.postalCode()) && !d.postalCode().matches("[0-9]{6}"))
            throw ApiException.badRequest("PINCODE_INVALID","Enter a six-digit pincode.");
        if ((d.latitude() == null) != (d.longitude() == null) ||
            d.latitude() != null && (d.latitude().abs().compareTo(java.math.BigDecimal.valueOf(90)) > 0 ||
            d.longitude().abs().compareTo(java.math.BigDecimal.valueOf(180)) > 0))
            throw ApiException.badRequest("KITCHEN_COORDINATES_INVALID","Choose a valid kitchen location.");
        if (StringUtils.hasText(d.fssaiNumber()) && !d.fssaiNumber().matches("[0-9]{14}"))
            throw ApiException.badRequest("FSSAI_NUMBER_INVALID","Enter the 14-digit FSSAI registration or licence number.");
        if (d.language() == null || !LANGUAGES.contains(d.language()))
            throw ApiException.badRequest("LANGUAGE_INVALID","Choose a supported language.");
    }
    /** True once the applicant has had their 18th birthday on {@code today} (29 February birthdays count from 1 March). */
    public static boolean adult(LocalDate dateOfBirth, LocalDate today) {
        return !dateOfBirth.isAfter(today.minusYears(MINIMUM_AGE));
    }
    private static void requiredText(String value,int limit) {
        if (!StringUtils.hasText(value) || value.length() > limit)
            throw ApiException.badRequest("ONBOARDING_FIELD_INVALID","Complete the required fields within their length limits.");
    }
    private static void optionalText(String value,int limit) {
        if (value != null && value.length() > limit)
            throw ApiException.badRequest("ONBOARDING_FIELD_TOO_LONG","One of the details exceeds its length limit.");
    }
}
