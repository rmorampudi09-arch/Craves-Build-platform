package in.craves.userchef.onboarding;

import in.craves.userchef.exception.ApiException;
import in.craves.userchef.web.ApiDtos.KycDocumentResponse;
import in.craves.userchef.web.ApiDtos.KycDocumentType;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static in.craves.userchef.onboarding.ChefOnboardingDtos.*;
import static org.junit.jupiter.api.Assertions.*;

class ChefOnboardingPolicyTest {
    static Details details(ProofKind proof,String licence) {
        return new Details("chef@example.test","Test","Chef",LocalDate.of(1990,1,1),"Kitchen","Description",
            "Test address",null,null,"Hyderabad","Telangana","500001",new BigDecimal("17.4"),new BigDecimal("78.4"),
            proof,proof==ProofKind.OTHER_GOVERNMENT_ID?"Voter ID":null,licence,"te",proof==ProofKind.OTHER_GOVERNMENT_ID?false:null,null);
    }
    static KycDocumentResponse doc(KycDocumentType type,String status) {
        return new KycDocumentResponse(UUID.randomUUID(),type,"image.jpg","documents","kyc/test","image/jpeg",20,status,
            null,null,Instant.now(),Instant.now());
    }
    static Details registeredBefore(Details d) {
        return new Details(d.email(),d.firstName(),d.lastName(),d.dateOfBirth(),d.kitchenName(),d.kitchenDescription(),d.addressLine1(),
            d.addressLine2(),d.landmark(),d.city(),d.state(),d.postalCode(),d.latitude(),d.longitude(),d.proofKind(),d.otherGovernmentId(),
            d.fssaiNumber(),d.language(),d.proofHasBack(),true);
    }
    @Test void newApplicantNeedsPanAndADifferentGovernmentId() {
        for(var proof:List.of(ProofKind.AADHAAR,ProofKind.OTHER_GOVERNMENT_ID)) {
            var chosen=details(proof,null);
            var all=ChefOnboardingPolicy.required(chosen).stream().map(type->doc(type,"UPLOADED")).toList();
            assertEquals("review",ChefOnboardingPolicy.resume(chosen,all,false));
            assertEquals("documents",ChefOnboardingPolicy.resume(chosen,all.stream().filter(d->d.documentType()!=KycDocumentType.TAX_ID_CARD).toList(),false));
        }
        for(var proof:List.of(ProofKind.PAN,ProofKind.BANK_STATEMENT)) {
            var all=ChefOnboardingPolicy.required(details(proof,null)).stream().map(type->doc(type,"UPLOADED")).toList();
            assertEquals("documents",ChefOnboardingPolicy.resume(details(proof,null),all,false));
            assertTrue(ChefOnboardingPolicy.proofAllowed(registeredBefore(details(proof,null))));
        }
        var base=details(ProofKind.OTHER_GOVERNMENT_ID,null);
        for(var name:List.of("PAN card","pan")) assertFalse(ChefOnboardingPolicy.proofAllowed(new Details(null,null,null,null,null,null,null,null,null,null,null,
            null,null,null,base.proofKind(),name,null,"en",null,null)));
        assertTrue(ChefOnboardingPolicy.proofAllowed(base));
    }
    @Test void aChefRegisteredBeforeThePanRuleKeepsTheSingleProof() {
        for(var proof:List.of(ProofKind.PAN,ProofKind.BANK_STATEMENT)) {
            var required=ChefOnboardingPolicy.required(proof,null,true);
            assertEquals(3,required.size());
            assertFalse(required.contains(KycDocumentType.SELECTED_PROOF_BACK));
            assertFalse(required.contains(KycDocumentType.TAX_ID_CARD));
            assertFalse(required.contains(KycDocumentType.APPLICANT_PHOTO));
        }
    }
    @Test void twoSidedChoicesRequireBothSidesOfSameSelectedProof() {
        for(var proof:List.of(ProofKind.AADHAAR,ProofKind.OTHER_GOVERNMENT_ID)) {
            assertEquals(5,ChefOnboardingPolicy.required(proof,null,false).size());
            assertTrue(ChefOnboardingPolicy.required(proof,null,false).contains(KycDocumentType.SELECTED_PROOF_BACK));
        }
    }
    @Test void onlyAnOtherGovernmentIdCanBeMarkedAsHavingNoBackSide() {
        assertFalse(ChefOnboardingPolicy.required(ProofKind.OTHER_GOVERNMENT_ID,false,false).contains(KycDocumentType.SELECTED_PROOF_BACK));
        assertTrue(ChefOnboardingPolicy.required(ProofKind.OTHER_GOVERNMENT_ID,true,false).contains(KycDocumentType.SELECTED_PROOF_BACK));
        assertTrue(ChefOnboardingPolicy.required(ProofKind.AADHAAR,false,false).contains(KycDocumentType.SELECTED_PROOF_BACK));
    }
    @Test void applicantsMustBeAtLeastEighteen() {
        var today=LocalDate.of(2026,10,9);
        assertTrue(ChefOnboardingPolicy.adult(LocalDate.of(2008,10,9),today));
        assertFalse(ChefOnboardingPolicy.adult(LocalDate.of(2008,10,10),today));
        assertFalse(ChefOnboardingPolicy.adult(LocalDate.of(2008,2,29),LocalDate.of(2026,2,28)));
        assertTrue(ChefOnboardingPolicy.adult(LocalDate.of(2008,2,29),LocalDate.of(2026,3,1)));
        var minor=details(ProofKind.PAN,null);
        var young=new Details(minor.email(),minor.firstName(),minor.lastName(),LocalDate.now().minusYears(17),minor.kitchenName(),
            minor.kitchenDescription(),minor.addressLine1(),null,null,minor.city(),minor.state(),minor.postalCode(),minor.latitude(),
            minor.longitude(),minor.proofKind(),null,null,"te",null,null);
        assertEquals("APPLICANT_UNDER_18",assertThrows(ApiException.class,()->ChefOnboardingPolicy.validateDraft(young)).getCode());
    }
    @Test void fssaiIsNotAskedAtSignup() {
        var docs=List.of(doc(KycDocumentType.KITCHEN_PHOTO_1,"APPROVED"),doc(KycDocumentType.KITCHEN_PHOTO_2,"UPLOADED"));
        assertEquals("documents",ChefOnboardingPolicy.resume(details(null,null),docs,false));
        var all=ChefOnboardingPolicy.required(ProofKind.OTHER_GOVERNMENT_ID,false,false).stream().map(type->doc(type,"UPLOADED")).toList();
        assertEquals("review",ChefOnboardingPolicy.resume(details(ProofKind.OTHER_GOVERNMENT_ID,null),all,false));
        assertFalse(ChefOnboardingPolicy.SECTIONS.contains("fssai"));
        assertEquals("documents",ChefOnboardingPolicy.resume(details(ProofKind.PAN,"12345678901234"),docs,true));
    }
    @Test void rejectedLicenceAndPhotoReturnToTheirSpecificCorrectionStep() {
        var photos=List.of(doc(KycDocumentType.KITCHEN_PHOTO_1,"APPROVED"),doc(KycDocumentType.KITCHEN_PHOTO_2,"REJECTED"));
        assertEquals("kitchen-photos",ChefOnboardingPolicy.resume(details(ProofKind.PAN,"12345678901234"),photos,true));
        var rejected=List.of(doc(KycDocumentType.KITCHEN_PHOTO_1,"APPROVED"),doc(KycDocumentType.KITCHEN_PHOTO_2,"APPROVED"),
            doc(KycDocumentType.FSSAI_LICENSE,"REJECTED"),doc(KycDocumentType.SELECTED_PROOF_FRONT,"APPROVED"));
        assertEquals("waiting",ChefOnboardingPolicy.resume(registeredBefore(details(ProofKind.PAN,"12345678901234")),rejected,true));
    }
    @Test void completedEvidenceIsReviewedBeforeItCanEnterWaiting() {
        var docs=ChefOnboardingPolicy.required(ProofKind.OTHER_GOVERNMENT_ID,false,false).stream().map(type->doc(type,"UPLOADED")).toList();
        assertEquals("review",ChefOnboardingPolicy.resume(details(ProofKind.OTHER_GOVERNMENT_ID,"12345678901234"),docs,false));
        assertEquals("waiting",ChefOnboardingPolicy.resume(details(ProofKind.OTHER_GOVERNMENT_ID,"12345678901234"),docs,true));
    }
    @Test void languageAndFileSignatureChecksRejectUnsupportedInput() {
        assertEquals(23,ChefOnboardingPolicy.LANGUAGES.size());
        assertTrue(ChefOnboardingContentService.validVideoSignature("video/mp4",new byte[]{0,0,0,20,'f','t','y','p',0,0,0,0}));
        assertFalse(ChefOnboardingContentService.validVideoSignature("video/mp4","<html>bad</html>".getBytes()));
        assertTrue(ChefOnboardingContentService.validVideoSignature("video/webm",new byte[]{0x1a,0x45,(byte)0xdf,(byte)0xa3}));
        assertThrows(ApiException.class,()->ChefOnboardingService.requireEditor(
            new in.craves.userchef.security.CurrentUser(UUID.randomUUID(),"test","9000000000",List.of("CUSTOMER"))));
    }
}
