package in.craves.auth.repository;

import in.craves.auth.domain.RefreshSession;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface RefreshSessionRepository extends JpaRepository<RefreshSession, UUID> {
    Optional<RefreshSession> findByRefreshTokenHash(String refreshTokenHash);

    /** Ends every live session of the person; returns how many. */
    @Modifying
    @Query(value = "UPDATE refresh_session SET revoked_at = now(), revoke_reason = :reason WHERE identity_id = :id AND revoked_at IS NULL", nativeQuery = true)
    int revokeAllLive(@Param("id") UUID identityId, @Param("reason") String reason);
}
