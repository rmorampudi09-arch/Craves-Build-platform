# Chef accept timer, release 1 (server) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** order-service can run the chef accept window as "N seconds plus a last-chance phase", tells both apps the deadline, the start of the last chance and the server time, tells the customer why an order was cancelled, and sends the chef one "last chance" notice. With the new setting at its default nothing changes.

**Architecture:** Extend the existing mechanism in `services/order-service` (`ChefAcceptanceWindowProperties`, `PaymentCallbackService`, `ChefAcceptanceWindowWorker`, `ChefAcceptanceResolutionService`, `ApiDtos.OrderResponse`). One new migration adds two nullable columns. No new tables, controllers or scheduled jobs.

**Tech Stack:** Java 21, Spring Boot, JdbcTemplate, Flyway, PostgreSQL, JUnit 5 + Mockito. Maven: `mvn -B -f services/order-service/pom.xml ...`.

**Spec:** `docs/superpowers/specs/2026-12-01-accept-timer-design.md` (sections 4 and 6.1). Read it before any task.

**Workspace:** a new git worktree of the Craves-Build-platform repository cut from `origin/main`, branch `feat/accept-timer-server`. Copy the spec and this plan into it under the same `docs/superpowers/` paths in the first commit. This work is independent of the branch `feat/custom-meal-plans-requests`.

## Global Constraints

- With `craves.chef-acceptance.window-seconds = 0` (the default) every order behaves exactly as on `origin/main`: same deadline (`timeout-minutes`), same 10 and 20 minute reminders, same API output except the additive fields in Task 3.
- New timing: phase 1 = `window-seconds`, last chance = `last-chance-seconds`, deadline = payment time + both. Production target 300 + 30.
- Accepted ranges: `window-seconds` 0 or 60 to 3600 (1 to 59 is treated as 60; above 3600 as 3600; negative as 0); `last-chance-seconds` 0 to 300 (negative as 0, above 300 as 300). `last-chance-seconds = 0` with a positive window means "no last-chance phase": the deadline is the window and `chef_acceptance_last_chance_at` stays null.
- Meal plan orders (`order_source = 'SUBSCRIPTION'`) are not touched: `subscription/SubscriptionOrderRepository` keeps setting its own deadline.
- The time-out path (`ChefAcceptanceResolutionService.timeoutExpiredOrder`, refund request, events) is not changed.
- An accept or reject that reaches the server before `chef_acceptance_expires_at` is honoured, in either phase.
- API changes are additive: no existing field is renamed, removed or changes meaning. `chefAcceptanceExpiresAt` stays where it is for the chef view.
- Migration: the next free version in `services/order-service/src/main/resources/db/migration` (V46 when this was written; re-check `origin/main` before writing it).
- Database tests in this service use `LEDGER_TEST_JDBC_URL`, `LEDGER_TEST_DB_USER`, `LEDGER_TEST_DB_PASSWORD` and `CRAVES_DISPOSABLE_TEST_DATABASE=true` against a throwaway local Postgres database named `chef_ledger_test`; follow `src/test/java/in/craves/order/service/ChefAutoAcceptDatabaseTest.java`. A task with a database test is not done until that test ran green, not skipped.
- Commit after every task. No push, no deploy in this plan.

## Review Focus

1. A deploy with default settings must change nothing. Pinned in Task 1 (`defaultsKeepTodaysTiming`) and Task 2 (`defaultTimingSetsNoLastChance`).
2. An order paid before the deploy (no last-chance time) keeps getting its 10 and 20 minute reminders after the new timing is switched on. Pinned in Task 4 (`ordersWithoutLastChanceKeepTheirReminders`).
3. The chef accepts during the last 30 seconds. Expected: accepted. Pinned in Task 2 (`acceptDuringTheLastChanceIsHonoured`).
4. The worker runs twice, or two instances run it. Expected: one last-chance notice per order. Pinned in Task 4 (`lastChanceNoticeIsRecordedOnce`).
5. A wrong setting (window 5, last chance 9999, negative values). Expected: clamped as in Global Constraints, never a deadline in the past. Pinned in Task 1 (`outOfRangeValuesAreClamped`).

---

### Task 1: Settings

**Files:**
- Modify: `services/order-service/src/main/java/in/craves/order/config/ChefAcceptanceWindowProperties.java`
- Modify: `services/order-service/src/main/resources/application.yml` (block `craves.chef-acceptance`, after `second-reminder-minutes`)
- Test: `services/order-service/src/test/java/in/craves/order/config/ChefAcceptanceWindowPropertiesTest.java` (extend)

**Interfaces:**
- Produces on `ChefAcceptanceWindowProperties`:
  - fields with getters and setters `int windowSeconds = 0`, `int lastChanceSeconds = 30`
  - `boolean newTiming()` — true when the clamped window is positive
  - `int validatedWindowSeconds()` — 0, or 60 to 3600 as in Global Constraints
  - `int validatedLastChanceSeconds()` — 0 to 300
  - `long deadlineSeconds()` — `newTiming()` ? window + last chance : `validatedTimeoutMinutes() * 60L`
  - `Long lastChanceAfterSeconds()` — the clamped window when `newTiming()` and the clamped last chance is positive, else `null`

- [ ] **Step 1: Write the failing tests**

```java
@Test void defaultsKeepTodaysTiming()        // new props: newTiming() false; deadlineSeconds() == 1800; lastChanceAfterSeconds() == null
@Test void fiveMinutesPlusThirtySeconds()    // window 300, lastChance 30: newTiming() true; deadlineSeconds() == 330; lastChanceAfterSeconds() == 300L
@Test void outOfRangeValuesAreClamped()      // window 5 -> 60; window 99999 -> 3600; window -1 -> newTiming() false; lastChance -3 -> 0; lastChance 9999 -> 300
@Test void zeroLastChanceMeansNoLastChancePhase() // window 300, lastChance 0: deadlineSeconds() == 300; lastChanceAfterSeconds() == null
@Test void timeoutMinutesStillRulesWhenWindowIsZero() // timeoutMinutes 45, window 0: deadlineSeconds() == 2700
```

- [ ] **Step 2: Run** `mvn -B -f services/order-service/pom.xml test -Dtest=ChefAcceptanceWindowPropertiesTest` — Expected: compilation failure (methods missing).
- [ ] **Step 3: Implement** the fields and methods. Add to `application.yml`:

```yaml
    # 0 = today's timing (timeout-minutes, reminders at 10 and 20). A positive value switches on
    # "window, then a last chance": production target 300 and 30.
    window-seconds: ${CRAVES_CHEF_ACCEPTANCE_WINDOW_SECONDS:0}
    last-chance-seconds: ${CRAVES_CHEF_ACCEPTANCE_LAST_CHANCE_SECONDS:30}
```

- [ ] **Step 4: Run** the same command — Expected: all tests in the class pass (the existing ones too).
- [ ] **Step 5: Commit** — `feat(order): settings for a chef accept window in seconds with a last chance`

---

### Task 2: Store the deadline and the start of the last chance at payment

**Files:**
- Create: `services/order-service/src/main/resources/db/migration/V46__chef_acceptance_last_chance.sql`
- Modify: `services/order-service/src/main/java/in/craves/order/service/PaymentCallbackService.java` (the UPDATE that sets `status = 'CHEF_ACCEPTANCE_PENDING'`, about lines 44-57)
- Test: `services/order-service/src/test/java/in/craves/order/service/ChefAcceptanceTimingDatabaseTest.java` (new)

**Interfaces:**
- Consumes: `deadlineSeconds()`, `lastChanceAfterSeconds()` (Task 1).
- Produces: columns `order_schema.customer_order.chef_acceptance_last_chance_at TIMESTAMPTZ NULL` and `chef_acceptance_last_chance_recorded_at TIMESTAMPTZ NULL`.

- [ ] **Step 1: Write the migration**

```sql
ALTER TABLE order_schema.customer_order
    ADD COLUMN IF NOT EXISTS chef_acceptance_last_chance_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS chef_acceptance_last_chance_recorded_at TIMESTAMPTZ;

COMMENT ON COLUMN order_schema.customer_order.chef_acceptance_last_chance_at IS
    'When the chef''s last-chance phase begins. Null for orders on the minutes-only timing.';
```

- [ ] **Step 2: Write the failing tests** (set-up as `ChefAutoAcceptDatabaseTest`; drive the public method of `PaymentCallbackService` that contains this UPDATE for one paid checkout order):

```java
@Test void defaultTimingSetsNoLastChance()     // props defaults: expires_at - requested_at == 30 minutes; last_chance_at IS NULL
@Test void newTimingSetsBothTimes()            // window 300, lastChance 30: expires_at - requested_at == 330 s; last_chance_at - requested_at == 300 s
@Test void payingAgainResetsTheLastChanceNotice() // last_chance_recorded_at set, then the same UPDATE path runs again for a retried payment: last_chance_recorded_at IS NULL
@Test void acceptDuringTheLastChanceIsHonoured() // order with last_chance_at in the past and expires_at 20 s ahead: ChefAcceptanceService accept succeeds, status CHEF_ACCEPTED
```

- [ ] **Step 3: Run** `mvn -B -f services/order-service/pom.xml test -Dtest=ChefAcceptanceTimingDatabaseTest` (database env set) — Expected: failures (columns or behaviour missing).
- [ ] **Step 4: Implement.** In the UPDATE: `chef_acceptance_expires_at = now() + (? * INTERVAL '1 second')` with `deadlineSeconds()`; `chef_acceptance_last_chance_at = now() + (CAST(? AS bigint) * INTERVAL '1 second')` with `lastChanceAfterSeconds()` (a null parameter gives null); `chef_acceptance_last_chance_recorded_at = NULL` beside the other reminder resets. Nothing else in that statement changes.
- [ ] **Step 5: Run** the same command — Expected: 4 pass, 0 skipped. Also run `-Dtest='ChefAutoAcceptDatabaseTest,OrderCancelledEventDatabaseTest'` — Expected: still green.
- [ ] **Step 6: Commit** — `feat(order): store when the chef's last chance begins`

---

### Task 3: Tell the apps

**Files:**
- Modify: `services/order-service/src/main/java/in/craves/order/web/ApiDtos.java` (`OrderResponse`, about lines 210-345)
- Modify: `services/order-service/src/main/java/in/craves/order/service/OrderService.java` (`mapOrder`, about line 751)
- Modify: `services/order-service/src/main/java/in/craves/order/service/OrderHistoryService.java` (the two `new OrderResponse(` sites, about lines 156 and 180) only if their queries already read the order row; see below
- Test: `services/order-service/src/test/java/in/craves/order/web/OrderResponsePrivacyTest.java`, `web/ChefOrderResponseContractTest.java` (extend), `service/ChefAcceptanceViewTest.java` (new, unit)

**Interfaces:**
- Produces in `ApiDtos`: `public record ChefAcceptanceView(@JsonInclude(NON_NULL) Instant expiresAt, @JsonInclude(NON_NULL) Instant lastChanceAt, @JsonInclude(NON_NULL) Instant serverTime, @JsonInclude(NON_NULL) String rejectionCode)` with a static factory `ChefAcceptanceView of(OrderStatus status, Instant expiresAt, Instant lastChanceAt, String rejectionCode, Instant now)`:
  - status `CHEF_ACCEPTANCE_PENDING` and `expiresAt` not null → `(expiresAt, lastChanceAt, now, null)`
  - status `CHEF_REJECTED` and `rejectionCode` not null → `(null, null, null, rejectionCode)`
  - anything else → `null`
- Produces on `OrderResponse`: one new last component `@JsonInclude(JsonInclude.Include.NON_NULL) ChefAcceptanceView chefAcceptance`, JSON name `chefAcceptance`. Every existing constructor and `with...`/`forChef` method passes it through (the two convenience constructors pass `null`). New method `OrderResponse withChefAcceptance(ChefAcceptanceView view)`.
- `OrderService.mapOrder` sets it from the row (`chef_acceptance_expires_at`, `chef_acceptance_last_chance_at`, `chef_rejection_code`, status) with `Instant.now()`, so the customer's own order view and the chef view both carry it. `forChef()` keeps it.
- `OrderHistoryService`: when a list query there selects from `order_schema.customer_order` with those columns available (or `SELECT *`), set it the same way; when a query lists columns explicitly and adding three columns is a one-line change, add them; otherwise leave the list views without it and say so in the report. The single-order views are what the apps' timers use.

JSON the apps will read (customer and chef, order waiting for the chef):

```json
"chefAcceptance": {"expiresAt": "2026-12-01T10:05:30Z", "lastChanceAt": "2026-12-01T10:05:00Z", "serverTime": "2026-12-01T10:00:28Z"}
```

Order on the old timing: no `lastChanceAt` key. Order the chef let run out: `"chefAcceptance": {"rejectionCode": "CHEF_ACCEPTANCE_TIMEOUT"}`; declined by the chef: `"CHEF_DECLINED"`. Any other status: no `chefAcceptance` key.

- [ ] **Step 1: Write the failing tests**

```java
// ChefAcceptanceViewTest
@Test void pendingOrderCarriesDeadlineLastChanceAndServerTime()
@Test void pendingOrderOnTheOldTimingHasNoLastChance()     // lastChanceAt null -> key absent in JSON
@Test void timedOutOrderCarriesOnlyTheCode()               // CHEF_REJECTED + CHEF_ACCEPTANCE_TIMEOUT
@Test void declinedOrderCarriesTheDeclineCode()            // CHEF_DECLINED
@Test void otherStatusesCarryNothing()                     // PREPARING, DELIVERED, CANCELLED -> of(...) == null
// OrderResponsePrivacyTest (extend)
@Test void customerViewShowsTheAcceptanceTimesButStillNoChefOnlyFields() // chefAcceptance present; customerNote, deliveryPartner, top-level chefAcceptanceExpiresAt absent as before
// ChefOrderResponseContractTest (extend)
@Test void chefViewKeepsChefAcceptanceExpiresAtAndAddsChefAcceptance()   // both present for a pending order; every field the test already pins is unchanged
```

- [ ] **Step 2: Run** `mvn -B -f services/order-service/pom.xml test -Dtest='ChefAcceptanceViewTest,OrderResponsePrivacyTest,ChefOrderResponseContractTest'` — Expected: compilation failure.
- [ ] **Step 3: Implement.** Keep the component order of `OrderResponse` and append the new one last, so positional constructor calls elsewhere need one more argument only.
- [ ] **Step 4: Run** the same command, then every test that builds an `OrderResponse`: `-Dtest='*OrderResponse*Test,BatchHoldCheckoutTest,ChefHandoverEventTest,MealPlanOrderNotificationTest'` — Expected: all green.
- [ ] **Step 5: Commit** — `feat(order): order responses carry the chef accept deadline, last chance and time-out reason`

---

### Task 4: Last-chance notice, and no 10/20 minute reminders on the new timing

**Files:**
- Modify: `services/order-service/src/main/java/in/craves/order/service/ChefAcceptanceWorkRepository.java`
- Modify: `services/order-service/src/main/java/in/craves/order/service/ChefAcceptanceResolutionService.java`
- Modify: `services/order-service/src/main/java/in/craves/order/service/ChefAcceptanceWindowWorker.java`
- Test: `services/order-service/src/test/java/in/craves/order/service/ChefAcceptanceLastChanceDatabaseTest.java` (new)

**Interfaces:**
- `ChefAcceptanceWorkRepository`:
  - `findFirstReminderCandidates` and `findSecondReminderCandidates` gain `AND chef_acceptance_last_chance_at IS NULL`.
  - new `List<ReminderCandidate> findLastChanceCandidates(int batchSize)`: status `CHEF_ACCEPTANCE_PENDING`, `chef_acceptance_last_chance_at <= now()`, `chef_acceptance_expires_at > now()`, `chef_acceptance_last_chance_recorded_at IS NULL`, ordered by `chef_acceptance_last_chance_at`, limited.
- `ChefAcceptanceResolutionService`: new `public boolean recordLastChance(UUID orderId, UUID chefIdentityId)` built like the private `recordReminder` (same lock, same outbox call, same style): returns false when the chef id is null, the order is no longer pending, the deadline has passed, the last chance has not begun, or it was already recorded. Otherwise saves one `NotificationOutboxEvent` and sets `chef_acceptance_last_chance_recorded_at = now()`.
  - event key `chef-acceptance-last-chance-<orderId>`, event type `CHEF_ACCEPTANCE_LAST_CHANCE`, role `CHEF`, channel `IN_APP`, template `CHEF_ACCEPTANCE_LAST_CHANCE_IN_APP`
  - title `Last <n> seconds` where n = whole seconds between `chef_acceptance_last_chance_at` and `chef_acceptance_expires_at`
  - body `Accept order #<number> now or it is cancelled.` with the order number written the way the existing "New order received" notice in this service writes it (`ChefAutoAcceptService` / `ChefAcceptanceInitialNotificationService`)
  - payload: `orderId`, `checkoutId`, `kitchenId`, `kitchenName`, `acceptanceExpiresAt`, `lastChanceAt`
- `ChefAcceptanceWindowWorker.process()`: after `sendInitialNotifications`, call a new `sendLastChanceNotices(batchSize)` that mirrors `sendFirstReminders` (kitchen lookup through `catalogClient`, warn-and-continue on failure). The order of the existing calls stays.

- [ ] **Step 1: Write the failing tests** (`ChefAcceptanceLastChanceDatabaseTest`, set-up as `ChefAutoAcceptDatabaseTest`):

```java
@Test void lastChanceNoticeIsRecordedOnce()            // order in its last chance: recordLastChance true, one outbox row with title "Last 30 seconds"; second call false, still one row
@Test void notRecordedBeforeTheLastChanceBegins()      // last_chance_at 2 minutes ahead: false, no outbox row
@Test void notRecordedAfterTheDeadline()               // expires_at in the past: false
@Test void notRecordedOnceTheChefAnswered()            // status CHEF_ACCEPTED: false
@Test void candidatesAreOnlyOrdersInTheirLastChance()  // one order in last chance, one before it, one on the old timing, one already recorded: findLastChanceCandidates returns the first only
@Test void ordersWithoutLastChanceKeepTheirReminders() // old-timing order 11 minutes old with the initial notice recorded: in findFirstReminderCandidates(10, ..); a new-timing order of the same age is not
```

- [ ] **Step 2: Run** `mvn -B -f services/order-service/pom.xml test -Dtest=ChefAcceptanceLastChanceDatabaseTest` (database env set) — Expected: compilation failure.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: 6 pass, 0 skipped.
- [ ] **Step 5: Commit** — `feat(order): one last-chance notice to the chef; minute reminders only on the old timing`

---

### Task 5: Whole-service check and hand-over notes

**Files:**
- Modify: `services/order-service/README.md` (section on chef acceptance; add one if none exists)
- Modify: any fixture of the service's standing safety tests that lists migrations, columns or settings and now fails (follow that test's own convention; do not weaken it)

- [ ] **Step 1: README**: the two new variables with defaults and ranges; what `0` means; the production switch-on values (`CRAVES_CHEF_ACCEPTANCE_WINDOW_SECONDS=300`, `CRAVES_CHEF_ACCEPTANCE_LAST_CHANCE_SECONDS=30`, `CRAVES_CHEF_ACCEPTANCE_WORKER_FIXED_DELAY_MS=5000`, and that `CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED` must be on for any time-out to happen); the new `chefAcceptance` response object with the three example shapes from Task 3; the note "meal plan orders are not affected"; the note "push notifications are not sent by this change: a chef whose app is closed does not hear a new order".
- [ ] **Step 2: Run the whole service suite** with the database env set: `mvn -B -f services/order-service/pom.xml clean verify`
  Expected: BUILD SUCCESS, 0 failures, 0 errors. List every skipped test class in the report with its reason; a test skipped because `LEDGER_TEST_JDBC_URL` is missing is not acceptable.
- [ ] **Step 3: Commit** — `docs(order): chef accept window in seconds, last chance and the chefAcceptance response`

---

## Not in this plan

- The customer and chef app screens: release 2 (its own plan, one app version).
- Changing production settings: done with the owner after both releases are out.
- Push notifications.
