package in.craves.userchef.onboarding;

import in.craves.userchef.onboarding.ChefFollowupStore.Call;
import in.craves.userchef.onboarding.ChefOnboardingDtos.AdminDraft;
import in.craves.userchef.onboarding.ChefOnboardingDtos.DraftApplicant;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Rings people who started the chef application and stopped before submitting, so the voice assistant can ask what
 * happened, help them finish and note their feedback. Never a nuisance: at most one call a day and three in all per
 * person, only in the daytime, never while they are still filling the form, and never again once they say no.
 * One call at a time (the Exotel plan has one line). shortcut: correct on one replica only; two replicas could each
 * place a call in the same minute, so add a database lock before running more than one.
 */
@Component
public class ChefFollowupJob {
    private static final Logger log = LoggerFactory.getLogger(ChefFollowupJob.class);
    static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");
    static final int MAX_CALLS = 3;
    static final Duration QUIET_AFTER_ACTIVITY = Duration.ofHours(1);
    static final Duration AFTER_A_TALK = Duration.ofDays(2);
    static final Duration LINE_BUSY = Duration.ofMinutes(12); // a call lasts at most 10
    static final int MAX_CALL_SECONDS = 600;
    static final Set<String> FINAL = Set.of("NOT_INTERESTED", "JUST_LOOKING", "WRONG_NUMBER", "DO_NOT_CALL");
    private static final Pattern MOBILE = Pattern.compile("(?<!\\d)(?:\\+?91|0)?([6-9]\\d{9})(?!\\d)");

    /** When the next call is due, or null with the reason no call is planned. */
    public record Plan(Instant at, String note) {}

    private final ChefOnboardingService onboarding;
    private final ChefFollowupStore store;
    private final ExotelCallClient exotel;
    private final SarvamCallClient sarvam;
    private final boolean enabled;
    private final Instant since;
    private final LocalTime from, until;
    private final Set<String> skip;

    public ChefFollowupJob(ChefOnboardingService onboarding, ChefFollowupStore store, ExotelCallClient exotel, SarvamCallClient sarvam,
                           @Value("${craves.chef-followup-calls.enabled:false}") boolean enabled,
                           @Value("${craves.chef-followup-calls.since:}") String since,
                           @Value("${craves.chef-followup-calls.from-hour:10}") int fromHour,
                           @Value("${craves.chef-followup-calls.until-hour:19}") int untilHour,
                           @Value("${craves.chef-followup-calls.skip-phones:}") String skipPhones) {
        this.onboarding = onboarding;
        this.store = store;
        this.exotel = exotel;
        this.sarvam = sarvam;
        this.enabled = enabled;
        Instant parsed = null;
        try { if (since != null && !since.isBlank()) parsed = Instant.parse(since.trim()); } catch (RuntimeException ignored) { }
        this.since = parsed;
        this.from = LocalTime.of(Math.clamp(fromHour, 9, 20), 0);
        this.until = LocalTime.of(Math.clamp(untilHour, 10, 21), 0);
        // Any text holding mobile numbers works, so the OTP test list can be bound here as it is.
        this.skip = skipPhones == null ? Set.of() : MOBILE.matcher(skipPhones).results().map(m -> m.group(1)).collect(Collectors.toSet());
    }

    /** Calls go out only when switched on, Sarvam or Exotel is set up, and a start date says who is recent enough to ring. */
    public boolean active() {
        return enabled && since != null && (sarvam.configured() || exotel.configured()) && from.isBefore(until);
    }

    public String window() {
        return from + " to " + until + " India time";
    }

    @Scheduled(initialDelayString = "${craves.chef-followup-calls.initial-delay-ms:180000}",
        fixedDelayString = "${craves.chef-followup-calls.fixed-delay-ms:300000}")
    public void run() {
        try {
            run(Instant.now());
        } catch (RuntimeException error) {
            log.warn("Chef follow-up calls skipped this run: {}", error.getClass().getSimpleName());
        }
    }

    void run(Instant now) {
        sync(now);
        if (!active() || !inWindow(now) || store.placedSince(now.minus(LINE_BUSY))) return;
        Map<UUID, List<Call>> calls = store.calls().stream().collect(Collectors.groupingBy(Call::identityId));
        Set<UUID> stopped = store.stopped();
        for (AdminDraft draft : onboarding.notSubmitted()) {
            DraftApplicant a = draft.applicant();
            Plan plan = plan(a, calls.getOrDefault(a.identityId(), List.of()), stopped.contains(a.identityId()), now);
            if (plan.at() == null || plan.at().isAfter(now)) continue;
            place(draft);
            return;
        }
    }

    private void place(AdminDraft draft) {
        DraftApplicant a = draft.applicant();
        UUID id = UUID.randomUUID();
        String phone = ChefFollowupStore.tenDigits(a.phoneNumber());
        String step = "MORE_INFORMATION_REQUIRED".equals(a.reviewStatus()) ? "changes-requested" : a.step();
        store.placing(id, a.identityId(), phone, a.firstName(), step, language(draft));
        try {
            // Sarvam's agent when it is set up (its own number, its own lines); else the Exotel line and our own agent.
            store.placed(id, sarvam.configured() ? sarvam.call(phone, a.firstName(), STEP_WORDS.getOrDefault(step, "partway through the form"), language(draft))
                : exotel.call(phone, MAX_CALL_SECONDS));
            log.info("Chef follow-up call placed call={} step={}", id, a.step());
        } catch (RuntimeException error) {
            // Kept as a row, so the line rests 12 minutes and this person is not tried again today.
            store.notPlaced(id);
            log.warn("Chef follow-up call not placed call={}: {}", id, error.getClass().getSimpleName());
        }
    }

    /** Reads back from Sarvam how the calls it placed for us went. Runs at any hour: a call placed at 18:55 ends after 19:00. */
    private void sync(Instant now) {
        if (!sarvam.configured()) return;
        Instant waiting = store.waitingSince();
        if (waiting == null) return;
        for (SarvamCallClient.Result result : sarvam.results(waiting.minusSeconds(60), now)) {
            if (!result.over()) continue;
            String outcome = result.outcome() == null ? null : result.outcome().toUpperCase(java.util.Locale.ROOT).replace(' ', '_');
            boolean known = outcome != null && ChefFollowupStore.OUTCOMES.contains(outcome);
            // Answered without a usable outcome stays open: Sarvam fills the agent's variables a little after the call ends.
            if (result.answered() || known) store.settle(result.attemptId(), result.answered(), known ? outcome : null, result.feedback(), result.language());
        }
    }

    /** Where the person stopped, in words the Sarvam agent can say (the gateway's own agent has the same list in prompt.py). */
    static final Map<String, String> STEP_WORDS = Map.of(
        "signed-in", "they signed in with their mobile number but did not start filling the form",
        "personal", "the first screen: basic details and the email code",
        "kitchen", "the kitchen details (kitchen name, address, location)",
        "kitchen-photos", "the two kitchen photos",
        "fssai", "the FSSAI licence step",
        "documents", "the ID proof upload",
        "review", "everything is filled in; only the final Submit is left",
        "changes-requested", "they submitted, Craves asked for changes, and they have not updated the application yet");

    /** The rules, in one place; the admin page shows the same answer the job acts on. */
    public Plan plan(DraftApplicant a, List<Call> calls, boolean stopped, Instant now) {
        if (stopped) return new Plan(null, "Stopped by an admin");
        String phone = ChefFollowupStore.tenDigits(a.phoneNumber());
        if (phone == null) return new Plan(null, "No mobile number saved");
        if (skip.contains(phone)) return new Plan(null, "Test number, never called");
        List<Call> made = calls.stream().filter(c -> !ChefFollowupStore.NOT_PLACED.equals(c.outcome())).toList();
        Call last = calls.isEmpty() ? null : calls.getLast();
        Call lastMade = made.isEmpty() ? null : made.getLast();
        if (lastMade != null && lastMade.outcome() != null && FINAL.contains(lastMade.outcome()))
            return new Plan(null, "They asked us not to call again");
        if (made.size() >= MAX_CALLS) return new Plan(null, "Called " + MAX_CALLS + " times, no more calls");
        if (since == null || a.lastActivityAt().isBefore(since)) return new Plan(null, "Stopped before follow-up calls began");
        Instant due = a.lastActivityAt().plus(QUIET_AFTER_ACTIVITY);
        if (last != null) {
            boolean talked = last.answeredAt() != null;
            Instant next = talked ? last.placedAt().plus(AFTER_A_TALK) : nextMorning(last.placedAt());
            if (next.isAfter(due)) due = next;
        }
        due = intoWindow(due);
        return new Plan(due, due.isAfter(now) ? "Next call planned" : "In the queue, one call at a time");
    }

    boolean inWindow(Instant at) {
        LocalTime time = at.atZone(INDIA).toLocalTime();
        return !time.isBefore(from) && time.isBefore(until);
    }

    private Instant nextMorning(Instant after) {
        return after.atZone(INDIA).toLocalDate().plusDays(1).atTime(from).atZone(INDIA).toInstant();
    }

    private Instant intoWindow(Instant at) {
        ZonedDateTime india = at.atZone(INDIA);
        if (india.toLocalTime().isBefore(from)) return india.toLocalDate().atTime(from).atZone(INDIA).toInstant();
        return india.toLocalTime().isBefore(until) ? at : nextMorning(at);
    }

    /** The language the call opens in: the one they chose on the form, else Telugu (Hyderabad); the agent follows the person after that. */
    static String language(AdminDraft draft) {
        String chosen = draft.details() == null ? null : draft.details().language();
        return chosen != null && Set.of("te", "hi", "kn").contains(chosen) ? chosen : "te";
    }
}
