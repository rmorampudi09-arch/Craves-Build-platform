package in.craves.userchef.onboarding;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import in.craves.userchef.exception.ApiException;
import in.craves.userchef.onboarding.ChefFollowupJob.Plan;
import in.craves.userchef.onboarding.ChefFollowupStore.Call;
import in.craves.userchef.onboarding.ChefOnboardingDtos.AdminDraft;
import in.craves.userchef.onboarding.ChefOnboardingDtos.DraftApplicant;
import in.craves.userchef.security.CurrentUser;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Admin centre, Follow-up calls: who the voice assistant rang or will ring, what they said, and a stop switch per person. */
@RestController
@RequestMapping("/api/v1/backoffice/chef-onboarding")
public class ChefFollowupController {
    public record CallView(Instant placedAt, boolean answered, String outcome, String feedback, String language, String step) {}
    /** Someone still in the application; {@code nextCallAt} is null when no call is planned and {@code note} says why. */
    public record Person(@JsonUnwrapped DraftApplicant applicant, boolean stopped, Instant nextCallAt, String note, List<CallView> calls) {}
    /** Someone we rang who has since submitted (or left the list): only what the call rows hold. */
    public record Past(UUID identityId, String name, String phoneNumber, List<CallView> calls) {}
    public record Page(boolean active, String window, List<Person> people, List<Past> finished) {}

    private final ChefOnboardingService onboarding;
    private final ChefFollowupStore store;
    private final ChefFollowupJob job;

    public ChefFollowupController(ChefOnboardingService onboarding, ChefFollowupStore store, ChefFollowupJob job) {
        this.onboarding = onboarding;
        this.store = store;
        this.job = job;
    }

    /** Under applications/, so it rides the gateway rule the drafts list already uses (a literal path beats {id}). */
    @GetMapping("/applications/follow-ups")
    public Page list(@AuthenticationPrincipal CurrentUser admin) {
        ChefOnboardingService.requireAdmin(admin);
        Map<UUID, List<Call>> calls = store.calls().stream()
            .collect(Collectors.groupingBy(Call::identityId, LinkedHashMap::new, Collectors.toList()));
        Set<UUID> stopped = store.stopped();
        Instant now = Instant.now();
        List<Person> people = new ArrayList<>();
        for (AdminDraft draft : onboarding.notSubmitted()) {
            DraftApplicant a = draft.applicant();
            List<Call> own = calls.remove(a.identityId());
            Plan plan = job.plan(a, own == null ? List.of() : own, stopped.contains(a.identityId()), now);
            people.add(new Person(a, stopped.contains(a.identityId()), plan.at(), plan.note(), views(own)));
        }
        List<Past> finished = calls.entrySet().stream().map(entry -> new Past(entry.getKey(), entry.getValue().getLast().name(),
            entry.getValue().getLast().phone(), views(entry.getValue()))).toList();
        return new Page(job.active(), job.window(), people, finished);
    }

    @PostMapping("/follow-ups/{identityId}/{action}")
    public Map<String, Boolean> change(@AuthenticationPrincipal CurrentUser admin, @PathVariable UUID identityId, @PathVariable String action) {
        ChefOnboardingService.requireEditor(admin);
        if ("stop".equals(action)) store.stop(identityId, admin.identityId());
        else if ("resume".equals(action)) store.resume(identityId);
        else throw ApiException.notFound("FOLLOW_UP_ACTION_UNKNOWN", "Choose stop or resume.");
        return Map.of("stopped", "stop".equals(action));
    }

    private static List<CallView> views(List<Call> calls) {
        return calls == null ? List.of() : calls.stream().map(c -> new CallView(c.placedAt(), c.answeredAt() != null, c.outcome(),
            c.feedback(), c.language(), c.step())).toList();
    }
}
