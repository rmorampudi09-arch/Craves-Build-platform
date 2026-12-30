package in.craves.userchef.onboarding;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

/** Follow-up calls placed to chef applicants and who must not be called (tables chef_followup_call, chef_followup_stop, V26). */
@Repository
public class ChefFollowupStore {
    /** What the person said the call came to. The first four end the calls for good. */
    public static final Set<String> OUTCOMES = Set.of("NOT_INTERESTED", "JUST_LOOKING", "WRONG_NUMBER", "DO_NOT_CALL",
        "WILL_COMPLETE", "NEEDS_HELP", "CALL_LATER");
    /** Set by the job when the phone company did not take the call; never by the person. */
    public static final String NOT_PLACED = "NOT_PLACED";

    public record Call(UUID id, UUID identityId, String phone, String name, String step, String language, Instant placedAt,
                       Instant answeredAt, String outcome, String feedback) {}

    private static final String COLUMNS = "id,identity_id,phone,name,step,language,placed_at,answered_at,outcome,feedback";
    private static final RowMapper<Call> CALL = (rs, row) -> new Call(rs.getObject("id", UUID.class),
        rs.getObject("identity_id", UUID.class), rs.getString("phone"), rs.getString("name"), rs.getString("step"),
        rs.getString("language"), rs.getTimestamp("placed_at").toInstant(),
        rs.getTimestamp("answered_at") == null ? null : rs.getTimestamp("answered_at").toInstant(),
        rs.getString("outcome"), rs.getString("feedback"));

    private final JdbcTemplate jdbc;

    public ChefFollowupStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Every call, oldest first. shortcut: reads the whole table; page it once calls pass a few thousand. */
    List<Call> calls() {
        return jdbc.query("SELECT " + COLUMNS + " FROM chef_followup_call ORDER BY placed_at,id", CALL);
    }

    Set<UUID> stopped() {
        return Set.copyOf(jdbc.queryForList("SELECT identity_id FROM chef_followup_stop", UUID.class));
    }

    boolean placedSince(Instant since) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM chef_followup_call WHERE placed_at>=?)",
            Boolean.class, java.sql.Timestamp.from(since)));
    }

    void placing(UUID id, UUID identityId, String phone, String name, String step, String language) {
        jdbc.update("INSERT INTO chef_followup_call(id,identity_id,phone,name,step,language) VALUES (?,?,?,?,?,?)",
            id, identityId, phone, name, step, language);
    }

    void placed(UUID id, String providerSid) {
        jdbc.update("UPDATE chef_followup_call SET provider_sid=? WHERE id=?", providerSid, id);
    }

    /** When the oldest call still waiting for its result from Sarvam was placed (last three hours only), or null. */
    Instant waitingSince() {
        java.sql.Timestamp oldest = jdbc.queryForObject("SELECT min(placed_at) FROM chef_followup_call WHERE provider_sid IS NOT NULL "
            + "AND outcome IS NULL AND placed_at>now()-interval '3 hours'", java.sql.Timestamp.class);
        return oldest == null ? null : oldest.toInstant();
    }

    /** What Sarvam reports for a call it placed for us; the outcome is written once. */
    void settle(String providerSid, boolean answered, String outcome, String feedback, String language) {
        jdbc.update("UPDATE chef_followup_call SET answered_at=CASE WHEN ? THEN COALESCE(answered_at,now()) ELSE answered_at END,"
            + "outcome=?,feedback=COALESCE(?,feedback),language=COALESCE(?,language) WHERE provider_sid=? AND outcome IS NULL "
            + "AND placed_at>now()-interval '3 hours'", answered, outcome, feedback, language, providerSid);
    }

    void notPlaced(UUID id) {
        jdbc.update("UPDATE chef_followup_call SET outcome=? WHERE id=?", NOT_PLACED, id);
    }

    /**
     * The phone line picked up a call for one of these numbers: if we rang that number in the last ten minutes and nobody has
     * answered that call yet, it is that call (also when the person missed it and rang straight back). Marks it answered.
     */
    public Optional<Call> answer(List<String> phones) {
        for (String phone : phones) {
            String digits = phone == null ? "" : phone.replaceAll("[^0-9]", "");
            if (digits.length() < 10) continue;
            List<Call> found = jdbc.query("UPDATE chef_followup_call SET answered_at=now() WHERE id=(SELECT id FROM chef_followup_call "
                + "WHERE phone=? AND outcome IS NULL AND answered_at IS NULL AND placed_at>now()-interval '10 minutes' "
                + "ORDER BY placed_at DESC LIMIT 1) RETURNING " + COLUMNS, CALL, digits.substring(digits.length() - 10));
            if (!found.isEmpty()) return Optional.of(found.getFirst());
        }
        return Optional.empty();
    }

    /** What the person said, written once per call by the phone line; false when the call is unknown or already has it. */
    public boolean record(UUID id, String outcome, String feedback, String language) {
        return jdbc.update("UPDATE chef_followup_call SET outcome=?,feedback=?,language=COALESCE(?,language),"
            + "answered_at=COALESCE(answered_at,now()) WHERE id=? AND outcome IS NULL AND placed_at>now()-interval '1 hour'",
            outcome, feedback, language, id) == 1;
    }

    void stop(UUID identityId, UUID admin) {
        jdbc.update("INSERT INTO chef_followup_stop(identity_id,stopped_by) VALUES (?,?) ON CONFLICT (identity_id) DO NOTHING",
            identityId, admin);
    }

    void resume(UUID identityId) {
        jdbc.update("DELETE FROM chef_followup_stop WHERE identity_id=?", identityId);
    }

    /** A dialable Indian mobile as 10 digits (accepts +91, 91 or a leading 0), or null. */
    public static String tenDigits(String phone) {
        String digits = phone == null ? "" : phone.replaceAll("[^0-9]", "");
        if (digits.length() == 12 && digits.startsWith("91")) digits = digits.substring(2);
        else if (digits.length() == 11 && digits.startsWith("0")) digits = digits.substring(1);
        return digits.matches("[6-9]\\d{9}") ? digits : null;
    }
}
