package in.craves.userchef.fssaidesk;

import static org.junit.jupiter.api.Assertions.assertEquals;

import in.craves.userchef.web.ApiDtos.KycDocumentType;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Downloaded files carry the chef's name and what they are; CSV cells cannot run as formulas. */
class FssaiDeskNamingTest {
    private static FssaiDeskService.Chef chef(String first, String last) {
        return new FssaiDeskService.Chef(UUID.randomUUID(), null, first, last, null, null, null, null, "REGISTRATION", null, null, null, null, null, false);
    }

    @Test
    void filesAreNamedAfterTheChef() {
        assertEquals("Kavitha_Naidu", FssaiDeskService.baseName(chef(" Kavitha ", "Naidu")));
        assertEquals("K_Sai_Krishna_O_Neil", FssaiDeskService.baseName(chef("K. Sai-Krishna", "O'Neil")));
        assertEquals("కవిత", FssaiDeskService.baseName(chef("కవిత", null)));
        assertEquals("chef", FssaiDeskService.baseName(chef(null, " / ")));
        assertEquals("pan", FssaiDeskService.kind(KycDocumentType.TAX_ID_CARD));
        assertEquals("chef_photo", FssaiDeskService.kind(KycDocumentType.APPLICANT_PHOTO));
        assertEquals("id_proof_front", FssaiDeskService.kind(KycDocumentType.SELECTED_PROOF_FRONT));
        assertEquals("id_proof_back", FssaiDeskService.kind(KycDocumentType.GOVERNMENT_ID_BACK));
        assertEquals("kitchen_photo_1", FssaiDeskService.kind(KycDocumentType.KITCHEN_PHOTO_1));
        assertEquals("fssai_certificate", FssaiDeskService.kind(KycDocumentType.FSSAI_LICENSE));
        assertEquals(".png", FssaiDeskService.extension("image/png", "x.jpg"));
        assertEquals(".heic", FssaiDeskService.extension("image/heic", "IMG_1.HEIC"));
        assertEquals("", FssaiDeskService.extension(null, "no-extension"));
        assertEquals("", FssaiDeskService.extension(null, "odd.../../etc"));
    }

    @Test
    void csvCellsAreQuotedAndNeverFormulas() {
        assertEquals("\"Asha \"\"Home\"\" Foods\"", FssaiDeskService.cell("Asha \"Home\" Foods"));
        assertEquals("\"'=HYPERLINK(1)\"", FssaiDeskService.cell("=HYPERLINK(1)"));
        assertEquals("\"'+919000000000\"", FssaiDeskService.cell("+919000000000"));
        assertEquals("\"\"", FssaiDeskService.cell(null));
    }
}
