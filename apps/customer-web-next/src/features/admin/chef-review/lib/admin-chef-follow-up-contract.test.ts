import assert from "node:assert/strict";
import test from "node:test";
import { callResult, followUpGroup, lastCall, parseFollowUpPage, stepWords } from "./admin-chef-follow-up-contract.ts";

const id = "22222222-2222-4222-8222-222222222222";
const applicant = { identityId: id, firstName: "Lakshmi", lastName: null, phoneNumber: "+919848012345", step: "kitchen", reviewStatus: "DRAFT",
  lastActivityAt: "2026-12-30T05:00:00Z", stopped: false, nextCallAt: "2026-12-31T04:30:00Z", note: "Next call planned", calls: [] as unknown[] };
const rang = (extra: object = {}) => ({ placedAt: "2026-12-30T06:00:00Z", answered: false, outcome: null, feedback: null, language: "te", step: "kitchen", ...extra });
const page = (people: unknown[], finished: unknown[] = []) => parseFollowUpPage({ active: true, window: "10:00 to 19:00 India time", people, finished });

test("reads the page and puts each person in the right list", () => {
  const parsed = page([
    applicant,
    { ...applicant, calls: [rang()] },
    { ...applicant, calls: [rang({ answered: true, outcome: "WILL_COMPLETE", feedback: "Was busy with a function at home" })] },
    { ...applicant, calls: [rang({ answered: true, outcome: "NEEDS_HELP", feedback: "Email code never came" })] },
    { ...applicant, nextCallAt: null, note: "They asked us not to call again", calls: [rang({ answered: true, outcome: "NOT_INTERESTED" })] },
    { ...applicant, nextCallAt: null, stopped: true, note: "Stopped by an admin" },
    { ...applicant, nextCallAt: null, note: "No mobile number saved", phoneNumber: null },
  ], [{ identityId: id, name: "Ravi", phoneNumber: "9222222222", calls: [rang({ answered: true, outcome: "WILL_COMPLETE" })] }]);
  assert.ok(parsed);
  assert.deepEqual(parsed.people.map(followUpGroup), ["queue", "unanswered", "talked", "help", "closed", "closed", "queue"]);
  assert.equal(parsed.people[0]!.name, "Lakshmi");
  assert.equal(followUpGroup(parsed.finished[0]!), "closed");
  assert.equal(parsed.finished[0]!.name, "Ravi");
  assert.equal(parsed.finished[0]!.open, false);
});

test("a call Exotel never took is not the person's last call", () => {
  const parsed = page([{ ...applicant, calls: [rang({ answered: true, outcome: "CALL_LATER" }), rang({ outcome: "NOT_PLACED" })] }]);
  assert.equal(lastCall(parsed!.people[0]!)?.outcome, "CALL_LATER");
  assert.equal(followUpGroup(parsed!.people[0]!), "talked");
});

test("says what happened in plain words", () => {
  assert.equal(callResult(rang() as never), "No answer");
  assert.equal(callResult(rang({ answered: true }) as never), "Picked up; the call ended before a result was saved");
  assert.equal(callResult(rang({ answered: true, outcome: "DO_NOT_CALL" }) as never), "Asked not to be called");
  assert.equal(stepWords("review"), "Only Submit is left");
  assert.equal(page([{ ...applicant, reviewStatus: "MORE_INFORMATION_REQUIRED" }])!.people[0]!.step, "changes-requested");
});

test("refuses a page it cannot trust", () => {
  assert.equal(parseFollowUpPage(null), null);
  assert.equal(parseFollowUpPage({ people: [], finished: "x" }), null);
  assert.equal(page([{ ...applicant, identityId: "nope" }]), null);
  assert.equal(page([{ ...applicant, calls: [{ placedAt: "yesterday" }] }]), null);
});
