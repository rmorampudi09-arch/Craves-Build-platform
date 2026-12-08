package in.craves.auth.service;

import in.craves.auth.domain.LoginAttempt;
import in.craves.auth.repository.LoginAttemptRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Saves a failed sign-in in its own transaction. The sign-in's transaction rolls back when it is refused, which used
 * to take the record of the failure with it.
 */
@Component
public class LoginFailureRecorder {
    private final LoginAttemptRepository attempts;

    public LoginFailureRecorder(LoginAttemptRepository attempts) {
        this.attempts = attempts;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void save(LoginAttempt attempt) {
        attempts.save(attempt);
    }
}
