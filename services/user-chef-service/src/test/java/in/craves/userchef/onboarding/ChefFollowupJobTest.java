package in.craves.userchef.onboarding;

import in.craves.userchef.onboarding.ChefFollowupJob.Plan;
import in.craves.userchef.onboarding.ChefFollowupStore.Call;
import in.craves.userchef.onboarding.ChefOnboardingDtos.AdminDraft;
import in.craves.userchef.onboarding.ChefOnboardingDtos.DraftApplicant;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ChefFollowupJobTest {
    // Wednesday 30 Dec 2026, 14:00 India time: inside the 10:00 to 19:00 calling hours.
    private static final Instant NOW = Instant.parse("2026-12-30T08:30:00Z");
    private static final String SINCE = "2026-12-29T00:00:00Z";

    private ChefOnboardingService onboarding;
    private ChefFollowupStore store;
    private ExotelCallClient exotel;
    private SarvamCallClient sarvam;
    private UUID id;

    @BeforeEach
    void setUp() {
        onboarding = mock(ChefOnboardingService.class);
        store = mock(ChefFollowupStore.class);
        exotel = mock(ExotelCallClient.class);
        sarvam = mock(SarvamCallClient.class);
        id = UUID.randomUUID();
        when(exotel.configured()).thenReturn(true);
        when(exotel.call(anyString(), anyInt())).thenReturn("sid-1");
        when(store.stopped()).thenReturn(Set.of());
        when(store.calls()).thenReturn(List.of());
    }

    private ChefFollowupJob job(boolean enabled, String since, String skip) {
        return new ChefFollowupJob(onboarding, store, exotel, sarvam, enabled, since, 10, 19, skip);
    }

    private ChefFollowupJob job() {
        return job(true, SINCE, "");
    }

    private DraftApplicant applicant(String phone, Duration idle) {
        return new DraftApplicant(id, "Lakshmi", null, null, false, phone, "kitchen", "DRAFT", null,
            NOW.minus(Duration.ofDays(1)), NOW.minus(idle), null, "Hyderabad", null);
    }

    private void listed(DraftApplicant applicant) {
        when(onboarding.notSubmitted()).thenReturn(List.of(new AdminDraft(applicant, null)));
    }

    private Call call(Duration ago, boolean answered, String outcome) {
        Instant placed = NOW.minus(ago);
        return new Call(UUID.randomUUID(), id, "9848012345", "Lakshmi", "kitchen", "te", placed, answered ? placed : null, outcome, null);
    }

    private Plan plan(DraftApplicant applicant, Call... calls) {
        return job().plan(applicant, List.of(calls), false, NOW);
    }

    @Test
    void ringsSomeoneWhoStoppedMoreThanAnHourAgo() {
        listed(applicant("+919848012345", Duration.ofHours(3)));
        job().run(NOW);
        verify(store).placing(any(), eq(id), eq("9848012345"), eq("Lakshmi"), eq("kitchen"), eq("te"));
        verify(exotel).call("9848012345", 600);
        verify(store).placed(any(), eq("sid-1"));
    }

    @Test
    void leavesAloneSomeoneStillFillingTheForm() {
        listed(applicant("+919848012345", Duration.ofMinutes(20)));
        job().run(NOW);
        verify(exotel, never()).call(anyString(), anyInt());
        assertEquals(NOW.plus(Duration.ofMinutes(40)), plan(applicant("+919848012345", Duration.ofMinutes(20))).at());
    }

    @Test
    void staysOffUntilSwitchedOnWithAStartDateAndExotel() {
        listed(applicant("+919848012345", Duration.ofHours(3)));
        job(false, SINCE, "").run(NOW);
        job(true, "", "").run(NOW);
        job(true, "not a date", "").run(NOW);
        when(exotel.configured()).thenReturn(false);
        job().run(NOW);
        verifyNoInteractions(store);
        verify(exotel, never()).call(anyString(), anyInt());
    }

    @Test
    void neverRingsAtNightOrWhileTheLineIsInUse() {
        listed(applicant("+919848012345", Duration.ofHours(3)));
        job().run(Instant.parse("2026-12-30T15:00:00Z")); // 20:30 India time
        job().run(Instant.parse("2026-12-30T03:00:00Z")); // 08:30 India time
        when(store.placedSince(NOW.minus(Duration.ofMinutes(12)))).thenReturn(true);
        job().run(NOW);
        verify(exotel, never()).call(anyString(), anyInt());
    }

    @Test
    void anUnansweredCallIsTriedAgainTheNextMorningNotTheSameDay() {
        DraftApplicant a = applicant("+919848012345", Duration.ofHours(8));
        assertEquals(Instant.parse("2026-12-31T04:30:00Z"), plan(a, call(Duration.ofHours(2), false, null)).at()); // 10:00 India time
        assertFalse(plan(a, call(Duration.ofHours(26), false, null)).at().isAfter(NOW));
    }

    @Test
    void afterATalkTheNextCallWaitsTwoDays() {
        DraftApplicant a = applicant("+919848012345", Duration.ofDays(1));
        assertTrue(plan(a, call(Duration.ofHours(30), true, "WILL_COMPLETE")).at().isAfter(NOW));
        assertFalse(plan(a, call(Duration.ofHours(50), true, "NEEDS_HELP")).at().isAfter(NOW));
    }

    @Test
    void stopsForGoodOnANoAfterThreeCallsOrWhenAnAdminSaysSo() {
        DraftApplicant a = applicant("+919848012345", Duration.ofHours(5));
        for (String no : List.of("NOT_INTERESTED", "JUST_LOOKING", "WRONG_NUMBER", "DO_NOT_CALL"))
            assertNull(plan(a, call(Duration.ofDays(5), true, no)).at(), no);
        assertNull(plan(a, call(Duration.ofDays(9), false, null), call(Duration.ofDays(8), false, null), call(Duration.ofDays(7), false, null)).at());
        assertNull(job().plan(a, List.of(), true, NOW).at());
        // A call Exotel never took does not use up one of the three.
        assertNotNull(plan(a, call(Duration.ofDays(9), false, "NOT_PLACED"), call(Duration.ofDays(8), false, null), call(Duration.ofDays(7), false, null)).at());
    }

    @Test
    void skipsPeopleFromBeforeTheStartDateTestNumbersAndBadNumbers() {
        assertNull(plan(applicant("+919848012345", Duration.ofDays(3))).at());
        assertNull(plan(applicant(null, Duration.ofHours(3))).at());
        assertNull(plan(applicant("+911234567890", Duration.ofHours(3))).at());
        Plan test = job(true, SINCE, "{\"+919848012345\":\"CHEF-E2E-001\",\"+919848012346\":\"CUST-E2E-002\"}")
            .plan(applicant("09848012345", Duration.ofHours(3)), List.of(), false, NOW);
        assertNull(test.at());
        assertEquals("Test number, never called", test.note());
    }

    @Test
    void aCallExotelRefusesIsKeptSoTheLineRestsAndThePersonIsNotTriedAgainToday() {
        listed(applicant("+919848012345", Duration.ofHours(3)));
        when(exotel.call(anyString(), anyInt())).thenThrow(new IllegalStateException("down"));
        job().run(NOW);
        verify(store).notPlaced(any());
        verify(store, never()).placed(any(), any());
        assertTrue(plan(applicant("+919848012345", Duration.ofHours(3)), call(Duration.ofMinutes(30), false, "NOT_PLACED")).at().isAfter(NOW));
    }

    @Test
    void sarvamPlacesTheCallWhenItIsSetUpAndExotelIsNotUsed() {
        when(sarvam.configured()).thenReturn(true);
        when(exotel.configured()).thenReturn(false);
        when(sarvam.call(anyString(), any(), anyString(), anyString())).thenReturn("attempt-1");
        listed(applicant("+919848012345", Duration.ofHours(3)));
        job().run(NOW);
        verify(sarvam).call("9848012345", "Lakshmi", "the kitchen details (kitchen name, address, location)", "te");
        verify(store).placed(any(), eq("attempt-1"));
        verify(exotel, never()).call(anyString(), anyInt());
    }

    @Test
    void sarvamResultsAreReadBackAtAnyHourAndOnlyFinishedCallsAreSettled() {
        when(sarvam.configured()).thenReturn(true);
        Instant night = Instant.parse("2026-12-30T15:00:00Z"); // 20:30 India time: no new calls, results still read
        Instant placed = night.minus(Duration.ofMinutes(20));
        when(store.waitingSince()).thenReturn(placed);
        when(sarvam.results(placed.minusSeconds(60), night)).thenReturn(List.of(
            new SarvamCallClient.Result("a-talked", true, true, "needs help", "Email code never came", "hi"),
            new SarvamCallClient.Result("a-no-answer", false, true, null, null, null),
            new SarvamCallClient.Result("a-still-on", true, false, null, null, null),
            new SarvamCallClient.Result("a-odd", true, true, "PROMISED_TO_PAY", "x", null)));
        job().run(night);
        verify(store).settle("a-talked", true, "NEEDS_HELP", "Email code never came", "hi");
        verify(store).settle("a-odd", true, null, "x", null);
        verify(store, never()).settle(eq("a-no-answer"), anyBoolean(), any(), any(), any());
        verify(store, never()).settle(eq("a-still-on"), anyBoolean(), any(), any(), any());
        verify(sarvam, never()).call(anyString(), any(), anyString(), anyString());
    }

    @Test
    void opensInTheLanguageChosenOnTheFormElseTelugu() {
        var details = ChefOnboardingPolicyTest.details(null, null);
        assertEquals("te", ChefFollowupJob.language(new AdminDraft(applicant("+919848012345", Duration.ZERO), null)));
        assertTrue(Set.of("te", "hi", "kn").contains(ChefFollowupJob.language(new AdminDraft(applicant("+919848012345", Duration.ZERO), details))));
    }
}
