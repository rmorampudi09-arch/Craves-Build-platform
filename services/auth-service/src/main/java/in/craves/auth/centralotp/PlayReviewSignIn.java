package in.craves.auth.centralotp;

import in.craves.auth.repository.AuthIdentityRepository;
import in.craves.auth.repository.AuthIdentityRoleRepository;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Google Play's reviewers must sign in to the rider app and can't receive our SMS: for one number, a rider sign-in may
 * also use a fixed code. Off until both settings are set. The SMS still goes out, so the owner of the number signs in as
 * usual and hears of every use. The code is refused unless the account is an approved rider's, and refused again once it
 * holds a chef or staff role, so it never opens those.
 */
@Component
public class PlayReviewSignIn {
    private static final Logger log = LoggerFactory.getLogger(PlayReviewSignIn.class);
    private final AuthIdentityRepository identities;
    private final AuthIdentityRoleRepository roles;
    private final String phone;
    private final byte[] code;

    public PlayReviewSignIn(AuthIdentityRepository identities, AuthIdentityRoleRepository roles,
            @Value("${CRAVES_PLAY_REVIEW_PHONE:}") String phone,
            @Value("${CRAVES_PLAY_REVIEW_CODE:}") String code) {
        if (!(phone.isEmpty() && code.isEmpty())
                && !(phone.matches("\\+91[6-9][0-9]{9}") && code.matches("[0-9]{6}"))) {
            // Never the values: this message reaches the logs.
            throw new IllegalArgumentException("CRAVES_PLAY_REVIEW_PHONE (+91 and 10 digits) and CRAVES_PLAY_REVIEW_CODE "
                    + "(6 digits) must both be set, or both be empty");
        }
        this.identities = identities;
        this.roles = roles;
        this.phone = phone;
        this.code = code.getBytes(StandardCharsets.UTF_8);
    }

    boolean accepts(String claimedPhone, String submittedCode, boolean riderApp) {
        if (!riderApp || phone.isEmpty() || !phone.equals(claimedPhone)
                || !MessageDigest.isEqual(code, submittedCode.getBytes(StandardCharsets.UTF_8))) {
            return false;
        }
        List<String> held = identities.findByPhoneNumber(claimedPhone)
                .map(identity -> roles.findRoleCodesByIdentityId(identity.getId())).orElse(List.of());
        boolean riderOnly = held.contains("RIDER") && Set.of("CUSTOMER", "RIDER").containsAll(held);
        if (riderOnly) { log.info("Play review sign-in accepted"); }
        else { log.warn("Play review sign-in refused: the account is not an approved rider's, or also holds a chef or staff role"); }
        return riderOnly;
    }
}
