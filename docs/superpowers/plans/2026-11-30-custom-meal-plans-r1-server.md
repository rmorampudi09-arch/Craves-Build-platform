# Custom meal plans, release 1 (server: requests and answers) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer can send a many-chef plan request, chefs can accept, reject, suggest and swap, every waiting step times out, and a fully accepted request reaches `READY_TO_PAY`. Nothing is charged and no subscription is created (that is release 2).

**Architecture:** A new package `in.craves.subscription.custom` inside `services/subscription-service`, beside the existing plan and subscription code, which is not changed except for one new read-only method on `CapacityService`. All rules that decide a state change live in one pure class (`CustomPlanRules`); services lock the request row, ask the rules, write, then send notices. Everything is behind `craves.subscription.custom-plans.enabled` (default `false`).

**Tech Stack:** Java 21, Spring Boot (web, jdbc `JdbcTemplate`, security), Flyway, PostgreSQL, JUnit 5 + Mockito + MockMvc. Maven: `mvn -B -f services/subscription-service/pom.xml ...`.

**Spec:** `docs/superpowers/specs/2026-11-30-custom-meal-plans-design.md` (sections 4, 6.1, 6.2, 6.3, 6.5). Read it before any task.

**Workspace:** a new git worktree of `https://github.com/rmorampudi09-arch/Craves-Build-platform.git` cut from `origin/main` (currently `df5a6bdfd`), branch `feat/custom-meal-plans-requests`. Copy the spec and this plan into it under the same `docs/superpowers/` paths in the first commit.

## Global Constraints

- Do not change behaviour of existing plans, subscriptions, capacity, billing or orders. The only edit outside the new package is the additive method in Task 4, `application.yml`, and `README.md`.
- Switch: `craves.subscription.custom-plans.enabled` from `CRAVES_SUBSCRIPTION_CUSTOM_PLANS_ENABLED`, default `false`. When off, every new route except `GET .../plan-requests/config` answers `404` with code `CUSTOM_PLANS_DISABLED`.
- Waiting times are settings, default 24 hours each: `chef-answer-hours`, `customer-answer-hours`, `pay-hours`.
- Days are ISO weekdays 1 to 6 (Monday to Saturday). Slots are exactly `BREAKFAST`, `LUNCH`, `DINNER`.
- Length is `WEEKLY` (1 week), `FORTNIGHTLY` (2 weeks) or `MONTHLY` (4 weeks).
- Delivery radius is the existing 10 km (`SubscriptionService.PLAN_RADIUS_METERS`).
- Price = sum of `unit_price x quantity` per week x weeks. No delivery line. Prices are fixed when the request is sent; only an accepted dish suggestion changes them.
- A chef never receives another chef's identity, kitchen or dishes. A chef sees the customer's first name and area only.
- Errors use `ApiException` with a stable code. SQL uses `JdbcTemplate` with the `subscription_schema.` prefix, as in `DayCreditRepository`.
- Database tests follow `DayCreditDatabaseTest`: `@EnabledIfEnvironmentVariable(named="SUBSCRIPTION_TEST_JDBC_URL", matches=".+")`, `@ResourceLock("disposable-subscription-migration-schema")`, drop and re-migrate in `@BeforeEach`. To run them set `SUBSCRIPTION_TEST_JDBC_URL=jdbc:postgresql://localhost:<port>/subscription_schema_test`, `SUBSCRIPTION_TEST_DB_USER`, `SUBSCRIPTION_TEST_DB_PASSWORD`, `CRAVES_DISPOSABLE_TEST_DATABASE=true` against a throwaway local Postgres. A task with a database test is not done until that test has actually run green, not been skipped.
- Tables from other schemas that a test needs (`catalog_schema.kitchen_profile`, `public.customer_address`, `public.customer_profile`) are created in the test and dropped in `@AfterEach`, as `MealPlanNearbyDatabaseTest` does.
- Commit after every task. No push, no deploy in this plan.

## Review Focus

1. Two people act on one request at the same moment (two chefs, or chef and sweep). Expected: the second action sees the first one's result; a meal is never answered twice. Pinned in Task 6 (`answeringAnAnsweredMealIsRefused`) and Task 9 (`sweepTwiceChangesNothingTheSecondTime`).
2. A chef calls a route with a request or meal that is not theirs; a customer calls with another customer's request. Expected: `404`, nothing revealed. Pinned in Task 5 (`anotherCustomersRequestIsNotFound`) and Task 6 (`aMealOfAnotherChefIsNotFound`).
3. Catalog is down or slow while sending a request or a dish suggestion. Expected: `503` with a clear code, nothing stored. Pinned in Task 5 (`catalogFailureStoresNothing`).
4. The notification service is down. Expected: the action still succeeds; the failure is logged. Pinned in Task 10 (`noticeFailureDoesNotFailTheAction`).
5. A swap target changes while the customer is still deciding (its chef rejects it, or it gets replaced). Expected: the swap is declined automatically and the asking chef gets a fresh deadline for the original meal. Pinned in Task 8 (`swapIsDeclinedWhenTheTargetStopsBeingSwappable`).

---

## File map

All new files are under `services/subscription-service/src/main/java/in/craves/subscription/custom/` (tests mirror the path under `src/test/java`).

| File | Responsibility |
|---|---|
| `resources/db/migration/V21__custom_plan_requests.sql` | Four new tables |
| `CustomPlanProperties.java` | Switch and waiting times |
| `CustomPlanModels.java` | Enums, rows, request and response records |
| `CustomPlanRules.java` | Pure decisions: who may do what, what happens next |
| `CustomPlanRepository.java` | All SQL for the four tables, row lock |
| `CustomPlanEligibility.java` | Chefs near an address for a day and slot; capacity room |
| `CustomPlanRequestService.java` | Customer actions |
| `CustomPlanChefService.java` | Chef actions |
| `CustomPlanSwapService.java` | Swap rules shared by customer and chef sides |
| `CustomPlanDeadlineService.java`, `CustomPlanDeadlineWorker.java` | Overdue steps |
| `CustomPlanNotifier.java` | In-app notices through notification-service |
| `CustomerPlanRequestController.java` | `/api/v1/subscriptions/plan-requests` |
| `ChefPlanRequestController.java` | `/api/v1/chef/plan-requests` |

---

### Task 1: Tables, switch, config route

**Files:**
- Create: `src/main/resources/db/migration/V21__custom_plan_requests.sql`, `custom/CustomPlanProperties.java`, `custom/CustomerPlanRequestController.java`
- Modify: `src/main/resources/application.yml` (under `craves.subscription`, after `refund-choice`)
- Test: `custom/CustomPlanMigrationDatabaseTest.java`, `custom/CustomerPlanRequestControllerTest.java`

**Interfaces:**
- Produces: `CustomPlanProperties` with `isEnabled()`, `getChefAnswerHours()`, `getCustomerAnswerHours()`, `getPayHours()`; `void requireEnabled()` throwing `ApiException.notFound("CUSTOM_PLANS_DISABLED", "Custom meal plans are not available yet")`.
- Produces: `GET /api/v1/subscriptions/plan-requests/config` returning `{"enabled":bool,"chefAnswerHours":24,"customerAnswerHours":24,"payHours":24}` for any signed-in user, also when the switch is off.

- [ ] **Step 1: Write the migration**

```sql
CREATE TABLE subscription_schema.plan_request (
    id UUID PRIMARY KEY,
    customer_identity_id UUID NOT NULL,
    customer_first_name VARCHAR(100) NOT NULL,
    customer_area VARCHAR(160),
    delivery_address_id UUID NOT NULL,
    billing_period VARCHAR(30) NOT NULL CHECK (billing_period IN ('WEEKLY','FORTNIGHTLY','MONTHLY')),
    status VARCHAR(30) NOT NULL CHECK (status IN ('WAITING','READY_TO_PAY','STARTED','REJECTED','CANCELLED','EXPIRED')),
    close_reason VARCHAR(40) CHECK (close_reason IN ('CHEF_REJECTED','CUSTOMER_CANCELLED','CUSTOMER_TIMEOUT','PAYMENT_TIMEOUT')),
    currency VARCHAR(3) NOT NULL DEFAULT 'INR',
    pay_by TIMESTAMPTZ,
    start_date DATE,
    group_id UUID,
    enrollment_key VARCHAR(120) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at TIMESTAMPTZ,
    CONSTRAINT ux_plan_request_enrollment UNIQUE (customer_identity_id, enrollment_key)
);
CREATE UNIQUE INDEX ux_plan_request_one_open ON subscription_schema.plan_request (customer_identity_id)
    WHERE status IN ('WAITING','READY_TO_PAY');
CREATE INDEX ix_plan_request_ready ON subscription_schema.plan_request (pay_by) WHERE status = 'READY_TO_PAY';

CREATE TABLE subscription_schema.plan_request_meal (
    id UUID PRIMARY KEY,
    request_id UUID NOT NULL REFERENCES subscription_schema.plan_request(id),
    iso_day_of_week SMALLINT NOT NULL CHECK (iso_day_of_week BETWEEN 1 AND 6),
    meal_slot_code VARCHAR(40) NOT NULL CHECK (meal_slot_code IN ('BREAKFAST','LUNCH','DINNER')),
    chef_identity_id UUID NOT NULL,
    kitchen_id UUID NOT NULL,
    kitchen_name VARCHAR(200) NOT NULL,
    menu_item_id UUID NOT NULL,
    item_name VARCHAR(200) NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
    unit_price NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
    status VARCHAR(30) NOT NULL CHECK (status IN ('WAITING_CHEF','ACCEPTED','SUGGESTED','SWAP_ASKED','REJECTED','REPLACED')),
    answer_by TIMESTAMPTZ,
    replacement_used BOOLEAN NOT NULL DEFAULT FALSE,
    suggestion_used BOOLEAN NOT NULL DEFAULT FALSE,
    replaces_meal_id UUID REFERENCES subscription_schema.plan_request_meal(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_plan_request_meal_request ON subscription_schema.plan_request_meal (request_id);
CREATE INDEX ix_plan_request_meal_chef ON subscription_schema.plan_request_meal (chef_identity_id, status);
CREATE INDEX ix_plan_request_meal_due ON subscription_schema.plan_request_meal (answer_by)
    WHERE status IN ('WAITING_CHEF','SUGGESTED','SWAP_ASKED','REJECTED');

CREATE TABLE subscription_schema.plan_request_suggestion (
    id UUID PRIMARY KEY,
    meal_id UUID NOT NULL REFERENCES subscription_schema.plan_request_meal(id),
    menu_item_id UUID,
    item_name VARCHAR(200),
    unit_price NUMERIC(10,2),
    iso_day_of_week SMALLINT CHECK (iso_day_of_week BETWEEN 1 AND 6),
    meal_slot_code VARCHAR(40) CHECK (meal_slot_code IN ('BREAKFAST','LUNCH','DINNER')),
    swap_with_meal_id UUID REFERENCES subscription_schema.plan_request_meal(id),
    note VARCHAR(200),
    status VARCHAR(30) NOT NULL CHECK (status IN ('WAITING_CUSTOMER','WAITING_OTHER_CHEF','ACCEPTED','DECLINED','EXPIRED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_plan_request_suggestion_changes CHECK (menu_item_id IS NOT NULL OR iso_day_of_week IS NOT NULL),
    CONSTRAINT ck_plan_request_suggestion_slot_pair CHECK ((iso_day_of_week IS NULL) = (meal_slot_code IS NULL)),
    CONSTRAINT ck_plan_request_suggestion_dish CHECK ((menu_item_id IS NULL) = (unit_price IS NULL) AND (menu_item_id IS NULL) = (item_name IS NULL))
);
CREATE UNIQUE INDEX ux_plan_request_suggestion_open ON subscription_schema.plan_request_suggestion (meal_id)
    WHERE status IN ('WAITING_CUSTOMER','WAITING_OTHER_CHEF');

CREATE TABLE subscription_schema.plan_request_event (
    id UUID PRIMARY KEY,
    request_id UUID NOT NULL REFERENCES subscription_schema.plan_request(id),
    meal_id UUID,
    actor_identity_id UUID,
    actor_role VARCHAR(20) NOT NULL CHECK (actor_role IN ('CUSTOMER','CHEF','SYSTEM')),
    action VARCHAR(40) NOT NULL,
    detail JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_plan_request_event_request ON subscription_schema.plan_request_event (request_id, created_at);
```

There is deliberately no unique index on `(request_id, iso_day_of_week, meal_slot_code)`: a swap exchanges two rows' slots in one transaction. One-meal-per-slot is enforced in the services under the request row lock (Task 3 `lockRequest`).

- [ ] **Step 2: Write the failing tests**

`CustomPlanMigrationDatabaseTest`: after migrate, `secondOpenRequestForTheSameCustomerIsRefused` (insert `WAITING`, insert another `WAITING` for the same customer, expect `DuplicateKeyException`); `aClosedRequestDoesNotBlockANewOne` (first is `CANCELLED`, second insert succeeds); `daySevenIsRefused` (meal with `iso_day_of_week = 7` fails the check).

`CustomerPlanRequestControllerTest` (`@WebMvcTest`, set up as `DayCreditControllerTest`): `configIsServedWhenSwitchIsOff` expects `200`, `$.enabled == false`, `$.chefAnswerHours == 24`; `configNeedsASignedInUser` expects `401` without a token.

- [ ] **Step 3: Run to verify they fail**

Run: `mvn -B -f services/subscription-service/pom.xml test -Dtest='CustomPlanMigrationDatabaseTest,CustomerPlanRequestControllerTest'`
Expected: compilation failure (classes missing).

- [ ] **Step 4: Implement**

`CustomPlanProperties` (`@Component @ConfigurationProperties(prefix = "craves.subscription.custom-plans")`): `boolean enabled = false; int chefAnswerHours = 24; int customerAnswerHours = 24; int payHours = 24;` plus `requireEnabled()`. A value below 1 falls back to 24.

`application.yml`:

```yaml
    custom-plans:
      # Off until the app release that uses it is out: customer-made plans with a chef per meal.
      enabled: ${CRAVES_SUBSCRIPTION_CUSTOM_PLANS_ENABLED:false}
      chef-answer-hours: ${CRAVES_SUBSCRIPTION_CUSTOM_PLANS_CHEF_ANSWER_HOURS:24}
      customer-answer-hours: ${CRAVES_SUBSCRIPTION_CUSTOM_PLANS_CUSTOMER_ANSWER_HOURS:24}
      pay-hours: ${CRAVES_SUBSCRIPTION_CUSTOM_PLANS_PAY_HOURS:24}
      deadline-sweep-enabled: ${CRAVES_SUBSCRIPTION_CUSTOM_PLANS_SWEEP_ENABLED:false}
```

`CustomerPlanRequestController` (`@RequestMapping("/api/v1/subscriptions/plan-requests")`) with only `GET /config` for now.

- [ ] **Step 5: Run to verify they pass**

Same command. Expected: all green, the database test not skipped.

- [ ] **Step 6: Commit** — `feat(subscription): custom plan request tables, switch and config route`

---

### Task 2: The rules

**Files:**
- Create: `custom/CustomPlanModels.java`, `custom/CustomPlanRules.java`
- Test: `custom/CustomPlanRulesTest.java`

**Interfaces:**
- Produces in `CustomPlanModels`:
  - `enum RequestStatus { WAITING, READY_TO_PAY, STARTED, REJECTED, CANCELLED, EXPIRED }`
  - `enum MealStatus { WAITING_CHEF, ACCEPTED, SUGGESTED, SWAP_ASKED, REJECTED, REPLACED }`
  - `enum SlotState { FREE, YOURS, CURRENT, SWAPPABLE, TAKEN }`
  - `enum RejectOutcome { AWAIT_REPLACEMENT, REJECT_REQUEST }`
  - `enum OverdueAction { CHEF_TIMEOUT, CUSTOMER_TIMEOUT, SWAP_TIMEOUT, REPLACEMENT_TIMEOUT }`
  - `record MealRow(UUID id, UUID requestId, int isoDayOfWeek, String mealSlotCode, UUID chefIdentityId, UUID kitchenId, String kitchenName, UUID menuItemId, String itemName, int quantity, BigDecimal unitPrice, MealStatus status, Instant answerBy, boolean replacementUsed, boolean suggestionUsed)`
  - `static int weeks(String billingPeriod)` returning 1, 2 or 4.
- Produces in `CustomPlanRules` (all `static`, no Spring, no SQL):
  - `RequestStatus settle(List<MealRow> liveMeals)` — `READY_TO_PAY` when every meal is `ACCEPTED`, else `WAITING`. "Live" means status is not `REPLACED`.
  - `void requireChefMayAnswer(MealRow meal, boolean incomingSwapWaitingForThisChef)` — throws `ApiException.conflict("MEAL_ALREADY_ANSWERED", ...)` unless status is `WAITING_CHEF`; throws `conflict("SWAP_QUESTION_OPEN", ...)` when the flag is true.
  - `void requireMaySuggest(MealRow meal)` — as above, plus `conflict("SUGGESTION_ALREADY_USED", "You can suggest once for this meal")` when `suggestionUsed`.
  - `RejectOutcome onChefReject(MealRow meal)` — `REJECT_REQUEST` when `replacementUsed`, else `AWAIT_REPLACEMENT`.
  - `void requireMayReplace(MealRow meal)` — status must be `REJECTED` or `SUGGESTED` and `replacementUsed` false, else `conflict("REPLACEMENT_ALREADY_USED", ...)` or `conflict("MEAL_NOT_REPLACEABLE", ...)`.
  - `SlotState slotState(MealRow asking, List<MealRow> liveMeals, Set<UUID> mealsInAnOpenSuggestion, int isoDayOfWeek, String mealSlotCode)` — `CURRENT` for the asking meal's own slot; `YOURS` for another meal of the same chef; `FREE` when no live meal is there; `SWAPPABLE` when another chef's meal is there with status `WAITING_CHEF` or `ACCEPTED` and its id is not in `mealsInAnOpenSuggestion`; otherwise `TAKEN`.
  - `OverdueAction onOverdue(MealRow meal)` — `WAITING_CHEF → CHEF_TIMEOUT`, `SUGGESTED → CUSTOMER_TIMEOUT`, `SWAP_ASKED → SWAP_TIMEOUT`, `REJECTED → REPLACEMENT_TIMEOUT`; any other status throws `IllegalStateException`.
  - `BigDecimal weeklyPrice(List<MealRow> liveMeals)` and `BigDecimal totalPrice(List<MealRow> liveMeals, String billingPeriod)`.

- [ ] **Step 1: Write the failing tests** in `CustomPlanRulesTest` (a small `meal(...)` builder in the test):

```java
@Test void allAcceptedIsReadyToPay()            // settle([ACCEPTED, ACCEPTED]) == READY_TO_PAY
@Test void oneWaitingKeepsTheRequestWaiting()   // settle([ACCEPTED, WAITING_CHEF]) == WAITING
@Test void firstRejectAsksForAReplacement()     // onChefReject(replacementUsed=false) == AWAIT_REPLACEMENT
@Test void rejectAfterReplacementEndsTheRequest() // onChefReject(replacementUsed=true) == REJECT_REQUEST
@Test void aSecondSuggestionIsRefused()         // requireMaySuggest(suggestionUsed=true) throws code SUGGESTION_ALREADY_USED
@Test void anAnsweredMealCannotBeAnsweredAgain()// requireChefMayAnswer(status=ACCEPTED,false) throws MEAL_ALREADY_ANSWERED
@Test void aSuggestedMealMayBeReplacedOnce()    // requireMayReplace(SUGGESTED,false) ok; (SUGGESTED,true) throws REPLACEMENT_ALREADY_USED
@Test void gridStates()                         // own slot CURRENT; same chef other meal YOURS; empty FREE;
                                                // other chef ACCEPTED -> SWAPPABLE; other chef WAITING_CHEF -> SWAPPABLE;
                                                // other chef REJECTED -> TAKEN; other chef ACCEPTED but in open suggestion -> TAKEN
@Test void overdueMapsEachWaitingStatus()       // the four mappings above; ACCEPTED throws IllegalStateException
@Test void priceIsDishTimesQuantityTimesWeeks() // meals 140x1 + 160x2, FORTNIGHTLY: weekly 460.00, total 920.00
@Test void weeksPerLength()                     // WEEKLY 1, FORTNIGHTLY 2, MONTHLY 4, anything else IllegalArgumentException
```

- [ ] **Step 2: Run** `mvn -B -f services/subscription-service/pom.xml test -Dtest=CustomPlanRulesTest` — Expected: compilation failure.
- [ ] **Step 3: Implement** the two files to the signatures above.
- [ ] **Step 4: Run** the same command — Expected: 11 tests pass.
- [ ] **Step 5: Commit** — `feat(subscription): custom plan request rules`

---

### Task 3: Repository

**Files:**
- Create: `custom/CustomPlanRepository.java`; extend `custom/CustomPlanModels.java`
- Test: `custom/CustomPlanRepositoryDatabaseTest.java`

**Interfaces:**
- Consumes: `MealRow`, `MealStatus`, `RequestStatus` (Task 2).
- Produces in `CustomPlanModels`:
  - `record RequestRow(UUID id, UUID customerIdentityId, String customerFirstName, String customerArea, UUID deliveryAddressId, String billingPeriod, RequestStatus status, String closeReason, String currency, Instant payBy, Instant createdAt)`
  - `record NewMeal(int isoDayOfWeek, String mealSlotCode, UUID chefIdentityId, UUID kitchenId, String kitchenName, UUID menuItemId, String itemName, int quantity, BigDecimal unitPrice)`
  - `record SuggestionRow(UUID id, UUID mealId, UUID menuItemId, String itemName, BigDecimal unitPrice, Integer isoDayOfWeek, String mealSlotCode, UUID swapWithMealId, String note, String status)`
- Produces in `CustomPlanRepository` (constructor takes `JdbcTemplate`):
  - `Optional<RequestRow> findByEnrollmentKey(UUID customer, String key)`
  - `RequestRow insertRequest(UUID customer, String firstName, String area, UUID addressId, String billingPeriod, String enrollmentKey)` — status `WAITING`; a second open request raises `DuplicateKeyException` (callers translate).
  - `UUID insertMeal(UUID requestId, NewMeal meal, Instant answerBy, boolean replacementUsed, UUID replacesMealId)` — status `WAITING_CHEF`.
  - `Optional<RequestRow> lockRequest(UUID requestId)` — `SELECT ... FOR UPDATE`. Every write path calls this first, inside its transaction.
  - `Optional<RequestRow> findRequest(UUID requestId)`; `List<RequestRow> listForCustomer(UUID customer, int limit)` newest first.
  - `List<MealRow> liveMeals(UUID requestId)` (not `REPLACED`), ordered by day then slot; `Optional<MealRow> findMeal(UUID requestId, UUID mealId)`.
  - `boolean moveMeal(UUID mealId, MealStatus from, MealStatus to, Instant answerBy)` — conditional on `from`; returns whether one row changed.
  - `void markSuggestionUsed(UUID mealId)`; `void applyDish(UUID mealId, UUID menuItemId, String itemName, BigDecimal unitPrice)`; `void applySlot(UUID mealId, int isoDayOfWeek, String mealSlotCode)`.
  - `UUID insertSuggestion(UUID mealId, UUID menuItemId, String itemName, BigDecimal unitPrice, Integer isoDayOfWeek, String mealSlotCode, UUID swapWithMealId, String note)` — status `WAITING_CUSTOMER`.
  - `Optional<SuggestionRow> openSuggestionForMeal(UUID mealId)`; `Optional<SuggestionRow> openSwapTargeting(UUID targetMealId)`; `Set<UUID> mealsInAnOpenSuggestion(UUID requestId)` (asking meals and swap targets); `boolean moveSuggestion(UUID suggestionId, String from, String to)`.
  - `boolean closeRequest(UUID requestId, RequestStatus to, String closeReason)` — only from `WAITING` or `READY_TO_PAY`; sets `closed_at`; also sets every open suggestion of the request to `EXPIRED`.
  - `boolean markReadyToPay(UUID requestId, Instant payBy)` — only from `WAITING`.
  - `List<UUID> requestIdsForChef(UUID chef, int limit)` newest first; `List<UUID> chefsOf(UUID requestId)` distinct chefs of live meals.
  - `List<MealRow> overdueMeals(Instant now, int limit)` (status in the four waiting ones, `answer_by <= now`, request still `WAITING`); `List<UUID> overduePayments(Instant now, int limit)`.
  - `void recordEvent(UUID requestId, UUID mealId, UUID actor, String actorRole, String action, String detailJson)`.

- [ ] **Step 1: Write the failing tests** (`CustomPlanRepositoryDatabaseTest`):

```java
@Test void insertedRequestAndMealsReadBack()        // 2 meals in; liveMeals size 2, statuses WAITING_CHEF, prices exact
@Test void moveMealOnlyFromTheExpectedStatus()      // moveMeal(id, WAITING_CHEF, ACCEPTED) true; same call again false
@Test void replacedMealIsNotLive()                  // moveMeal(.., REJECTED) then (REJECTED -> REPLACED): liveMeals excludes it
@Test void onlyOneOpenSuggestionPerMeal()           // second insertSuggestion on the same meal throws DuplicateKeyException
@Test void openSuggestionSetCoversAskerAndSwapTarget() // swap suggestion from A targeting B: set contains A and B
@Test void closingExpiresOpenSuggestions()          // closeRequest(REJECTED,"CHEF_REJECTED") true; suggestion status EXPIRED; second close false
@Test void overdueListsOnlyWaitingMealsOfOpenRequests() // past answer_by + WAITING request listed; ACCEPTED meal and CANCELLED request not listed
@Test void enrollmentKeyFindsTheSameRequest()       // findByEnrollmentKey returns the inserted row
```

- [ ] **Step 2: Run** `mvn -B -f services/subscription-service/pom.xml test -Dtest=CustomPlanRepositoryDatabaseTest` — Expected: compilation failure.
- [ ] **Step 3: Implement** to the signatures above (row mappers private, SQL as text blocks or concatenated strings as in `DayCreditRepository`).
- [ ] **Step 4: Run** the same command with the database env set — Expected: 8 pass, 0 skipped.
- [ ] **Step 5: Commit** — `feat(subscription): custom plan request repository`

---

### Task 4: Who can cook this meal

**Files:**
- Create: `custom/CustomPlanEligibility.java`
- Modify: `capacity/CapacityService.java` (add one public method after `isPlanBookable`, about line 197)
- Test: `custom/CustomPlanEligibilityDatabaseTest.java`, `capacity/CapacityWeeklyRoomDatabaseTest.java`

**Interfaces:**
- Produces in `CapacityService`: `public boolean hasWeeklyRoom(UUID chefIdentityId, UUID menuItemId, int isoDayOfWeek, String mealSlotCode, int units)` — read-only. False when: the chef is frozen (`repository.getControl`), no slot rule exists for that day and slot, the rule's sales are disabled, slot units would exceed `subscriptionCapacityUnits`, or a per-dish rule exists and is disabled or would be exceeded. It applies the same arithmetic as the `WEEKLY` branch of `validateRecurringCapacity` (lines 421-434): reuse those repository calls; do not change `validateRecurringCapacity`.
- Produces in `CustomPlanModels`: `record EligibleChef(UUID chefIdentityId, UUID kitchenId, String kitchenName, int distanceMeters, boolean full, List<UUID> blockedMenuItemIds)`; `record KitchenRef(UUID kitchenId, String kitchenName, UUID chefIdentityId)`.
- Produces in `CustomPlanEligibility` (`@Component`, takes `JdbcTemplate`, `CapacityService`):
  - `List<EligibleChef> chefsFor(UUID customerIdentityId, UUID addressId, int isoDayOfWeek, String mealSlotCode)` — kitchens with `kp.status = 'ACTIVE'` within 10 km of the customer's active address that have a `chef_capacity_rule` row for that day and slot; `full` = `!hasWeeklyRoom(chef, null, day, slot, 1)`; `blockedMenuItemIds` = dishes whose `chef_menu_item_capacity_rule` for that day and slot has sales disabled or `max_subscription_units = 0` (the app hides these in the dish picker); ordered by distance. Unknown or foreign address: `ApiException.badRequest("DELIVERY_ADDRESS_REQUIRED", ...)`.
  - `Optional<KitchenRef> kitchenOf(UUID chefIdentityId)` — active kitchen only.
  - `boolean hasRoom(UUID chef, UUID menuItemId, int isoDayOfWeek, String mealSlotCode, int units)` — delegates to `hasWeeklyRoom`.
  - `Optional<String[]> customerNameAndArea(UUID customerIdentityId, UUID addressId)` — `first_name` from `public.customer_profile`; area from `public.customer_address`. Read `services/user-chef-service/src/main/resources/db/migration/V1__user_chef_schema.sql` lines 12-40 and later user-chef migrations that alter `customer_address`: use the locality/area column; when none exists use `city`.

  For the slot-only check pass `menuItemId = null` to `hasWeeklyRoom`; a null dish skips the per-dish rule.

- [ ] **Step 1: Write the failing tests**

`CapacityWeeklyRoomDatabaseTest`: `noRuleMeansNoRoom`; `roomUntilTheSlotLimit` (rule with `subscription_capacity_units = 2`: units 2 true, units 3 false); `disabledDishHasNoRoom` (menu rule with sales disabled: false for that dish, true for another dish); `frozenChefHasNoRoom`.

`CustomPlanEligibilityDatabaseTest` (creates the three foreign tables): `chefInsideTenKmWithARuleIsListed`; `chefWithoutARuleForThatSlotIsNotListed`; `chefBeyondTenKmIsNotListed`; `fullChefIsListedAsFull`; `dishWithZeroLimitIsListedAsBlocked`; `inactiveKitchenIsNotListed`; `anotherCustomersAddressIsRefused` (code `DELIVERY_ADDRESS_REQUIRED`); `nameAndAreaComeFromProfileAndAddress`.

- [ ] **Step 2: Run** `mvn -B -f services/subscription-service/pom.xml test -Dtest='CapacityWeeklyRoomDatabaseTest,CustomPlanEligibilityDatabaseTest'` — Expected: compilation failure.
- [ ] **Step 3: Implement.** Distance uses the same `metresBetween` SQL helper as `SubscriptionRepository` (make it package-visible or copy the expression; do not change its maths).
- [ ] **Step 4: Run** the same command, then the whole capacity package: `-Dtest='in.craves.subscription.capacity.*Test'` — Expected: all pass, nothing that passed before fails.
- [ ] **Step 5: Commit** — `feat(subscription): eligible chefs and weekly room check for custom plans`

---

### Task 5: Customer sends, reads and cancels a request

**Files:**
- Create: `custom/CustomPlanRequestService.java`; extend `custom/CustomPlanModels.java`, `custom/CustomerPlanRequestController.java`
- Test: `custom/CustomPlanRequestServiceTest.java` (Mockito), `custom/CustomerPlanRequestControllerTest.java` (extend)

**Interfaces:**
- Consumes: `CustomPlanRepository` (Task 3), `CustomPlanEligibility` (Task 4), `CustomPlanRules` (Task 2), `PlanCatalogClient.requireSellableOwnedItem(UUID menuItemId, UUID expectedChefIdentityId)` returning `MenuItem(id, kitchenId, itemName, category, foodType, price, currency, available, status)`, `CustomPlanProperties`.
- Produces request records: `CreatePlanRequest(UUID deliveryAddressId, String billingPeriod, List<CreatePlanMeal> meals)`, `CreatePlanMeal(Integer isoDayOfWeek, String mealSlotCode, UUID chefIdentityId, UUID menuItemId, Integer quantity)`.
- Produces response records:
  - `PlanRequestResponse(UUID id, String status, String closeReason, String billingPeriod, int weeks, UUID deliveryAddressId, Instant payBy, BigDecimal weeklyPrice, BigDecimal totalPrice, String currency, Instant createdAt, List<MealResponse> meals)`
  - `MealResponse(UUID id, int isoDayOfWeek, String mealSlotCode, UUID chefIdentityId, UUID kitchenId, String kitchenName, UUID menuItemId, String itemName, int quantity, BigDecimal unitPrice, String status, Instant answerBy, boolean replacementUsed, SuggestionResponse suggestion)`
  - `SuggestionResponse(UUID id, String kind, UUID menuItemId, String itemName, BigDecimal unitPrice, Integer isoDayOfWeek, String mealSlotCode, UUID swapWithMealId, String note, String status)` with `kind` one of `DISH`, `SLOT`, `DISH_AND_SLOT`, `SWAP`.
- Produces service methods: `PlanRequestResponse create(CreatePlanRequest request, String idempotencyKey, CurrentUser user)`, `List<PlanRequestResponse> listMine(CurrentUser user)` (10 newest), `PlanRequestResponse getMine(UUID requestId, CurrentUser user)`, `PlanRequestResponse cancel(UUID requestId, CurrentUser user)`, and package-visible `PlanRequestResponse view(RequestRow row)` used by later tasks.
- Produces routes on `CustomerPlanRequestController`: `GET /eligible-chefs?addressId=&isoDayOfWeek=&mealSlotCode=`, `POST /` (header `Idempotency-Key`, same header rules as `SubscriptionController` uses for `createSubscription`), `GET /mine`, `GET /{requestId}`, `POST /{requestId}/cancel`.

`create` rules, in this order, each with its own error code:
1. `requireEnabled()`; role `CUSTOMER` else `403 FORBIDDEN`; `user.deletionPendingFor("CUSTOMER")` → `409 ACCOUNT_DELETION_PENDING`.
2. Same idempotency key seen before → return that request unchanged.
3. `billingPeriod` in the three values → else `400 INVALID_LENGTH`. Meals: 1 to 18 → else `400 INVALID_MEALS`. Each meal: day 1-6, slot in the three, quantity 1-20 → `400 INVALID_MEAL`. Two meals on one day and slot → `400 DUPLICATE_MEAL_SLOT`.
4. Address belongs to the customer and is active (`customerNameAndArea` present) → else `400 DELIVERY_ADDRESS_REQUIRED`.
5. Per distinct chef: `kitchenOf(chef)` present and `SubscriptionRepository.isAddressNearChef(customer, address, chef, 10000)` → else `400 CHEF_OUT_OF_RANGE` naming the kitchen.
6. Per meal: `requireSellableOwnedItem(menuItemId, chef)`; a `ResponseStatusException` with 409 or 403 becomes `409 DISH_NOT_AVAILABLE` naming the dish; any other failure of the catalog call becomes `503 CATALOG_UNAVAILABLE`. Then `hasRoom(...)` → else `409 CHEF_FULL` naming the kitchen, day and slot.
7. Insert the request and meals with `answerBy = now + chefAnswerHours`. `DuplicateKeyException` on the one-open index → `409 PLAN_REQUEST_ALREADY_OPEN`.
8. Record event `REQUEST_SENT`.

`cancel`: lock; status must be `WAITING` or `READY_TO_PAY` else `409 REQUEST_CLOSED`; `closeRequest(CANCELLED, "CUSTOMER_CANCELLED")`; event `REQUEST_CANCELLED`.

- [ ] **Step 1: Write the failing tests**

`CustomPlanRequestServiceTest`:

```java
@Test void sendsARequestWithSnapshotPrices()      // catalog returns price 160.00 "Paneer Butter Masala": stored NewMeal has that name and price; answerBy == now+24h
@Test void sameIdempotencyKeyReturnsTheSameRequest() // second create: repository.insertRequest never called again
@Test void twoMealsInOneSlotAreRefused()          // code DUPLICATE_MEAL_SLOT
@Test void sundayIsRefused()                      // isoDayOfWeek 7 -> INVALID_MEAL
@Test void chefOutOfRangeIsRefused()              // isAddressNearChef false -> CHEF_OUT_OF_RANGE
@Test void fullChefIsRefused()                    // hasRoom false -> CHEF_FULL
@Test void dishOffSaleIsRefused()                 // catalog throws 409 -> DISH_NOT_AVAILABLE
@Test void catalogFailureStoresNothing()          // catalog throws ResourceAccessException -> status 503 code CATALOG_UNAVAILABLE; insertRequest never called
@Test void secondOpenRequestIsRefused()           // insertRequest throws DuplicateKeyException -> PLAN_REQUEST_ALREADY_OPEN
@Test void anotherCustomersRequestIsNotFound()    // getMine with a row owned by someone else -> 404 PLAN_REQUEST_NOT_FOUND
@Test void cancelClosesAnOpenRequest()            // closeRequest(id, CANCELLED, "CUSTOMER_CANCELLED") called
@Test void cancelOfAClosedRequestIsRefused()      // status REJECTED -> REQUEST_CLOSED
@Test void switchOffRefusesEverything()           // enabled=false -> 404 CUSTOM_PLANS_DISABLED from create, listMine, getMine, cancel
```

Controller test additions: `createNeedsAnIdempotencyKey` (400), `createPassesTheBodyToTheService` (201 or 200 as `SubscriptionController` does for create; assert `$.status == "WAITING"`), `eligibleChefsNeedsAllThreeParameters` (400).

- [ ] **Step 2: Run** `mvn -B -f services/subscription-service/pom.xml test -Dtest='CustomPlanRequestServiceTest,CustomerPlanRequestControllerTest'` — Expected: compilation failure.
- [ ] **Step 3: Implement.** `create` and `cancel` are `@Transactional`. Validation runs before any insert so step 6's failure leaves nothing stored.
- [ ] **Step 4: Run** the same command — Expected: all pass.
- [ ] **Step 5: Commit** — `feat(subscription): customers send, read and cancel custom plan requests`

---

### Task 6: Chef lists, accepts and rejects

**Files:**
- Create: `custom/CustomPlanChefService.java`, `custom/ChefPlanRequestController.java`; extend `custom/CustomPlanModels.java`
- Test: `custom/CustomPlanChefServiceTest.java`, `custom/ChefPlanRequestControllerTest.java`

**Interfaces:**
- Consumes: Tasks 2-5.
- Produces response records:
  - `ChefPlanRequestResponse(UUID requestId, String bucket, String status, String customerFirstName, String customerArea, String billingPeriod, int weeks, BigDecimal weeklyAmount, BigDecimal totalAmount, Instant answerBy, List<MealResponse> meals, List<SwapQuestionResponse> swapQuestions)` — `meals` holds only this chef's live meals; `weeklyAmount` is the sum of only those; `answerBy` is the earliest open deadline that this chef must meet; `bucket` is `TO_ANSWER` (a meal of theirs is `WAITING_CHEF` or a swap question waits for them), `WAITING_OTHERS` (request open, nothing for them to do) or `CLOSED`.
  - `SwapQuestionResponse(UUID suggestionId, UUID mealId, int fromIsoDayOfWeek, String fromMealSlotCode, int toIsoDayOfWeek, String toMealSlotCode, Instant answerBy)` — filled in Task 8; empty list until then.
- Produces service methods: `List<ChefPlanRequestResponse> list(CurrentUser chef)` (50 newest), `ChefPlanRequestResponse get(UUID requestId, CurrentUser chef)`, `ChefPlanRequestResponse accept(UUID requestId, UUID mealId, CurrentUser chef)`, `ChefPlanRequestResponse reject(UUID requestId, UUID mealId, CurrentUser chef)`, and package-visible `void chefRejected(RequestRow request, MealRow meal, UUID actor, String actorRole)` and `void settle(UUID requestId)` reused by Tasks 7-9.
- Produces routes (`@RequestMapping("/api/v1/chef/plan-requests")`): `GET /`, `GET /{requestId}`, `POST /{requestId}/meals/{mealId}/accept`, `POST /{requestId}/meals/{mealId}/reject`.

Rules:
- Role `CHEF` else `403`. A request with no live or replaced meal of this chef, or a meal whose `chefIdentityId` differs → `404 PLAN_REQUEST_NOT_FOUND` (never 403: do not reveal it exists).
- Every action: `lockRequest`; request status must be `WAITING` else `409 REQUEST_CLOSED`.
- `accept`: `requireChefMayAnswer`; kitchen still active (`kitchenOf`) and `hasRoom(...)` → else `409 CHEF_FULL` ("No room left for this meal. Suggest another day or reject."); `moveMeal(WAITING_CHEF → ACCEPTED, null)`; a `false` return → `409 MEAL_ALREADY_ANSWERED`; event `MEAL_ACCEPTED`; `settle`.
- `reject`: `requireChefMayAnswer`; `chefRejected(...)`.
- `chefRejected`: `onChefReject(meal)`. `AWAIT_REPLACEMENT` → `moveMeal(meal.status → REJECTED, now + customerAnswerHours)`, event `MEAL_REJECTED`. `REJECT_REQUEST` → `closeRequest(REJECTED, "CHEF_REJECTED")`, event `REQUEST_REJECTED`.
- `settle`: `CustomPlanRules.settle(liveMeals)`; on `READY_TO_PAY` call `markReadyToPay(now + payHours)`, event `REQUEST_READY_TO_PAY`.

- [ ] **Step 1: Write the failing tests** (`CustomPlanChefServiceTest`):

```java
@Test void chefSeesOnlyTheirOwnMeals()           // request with meals of chef A and chef B: get(A).meals has only A's; weeklyAmount sums only A's
@Test void aMealOfAnotherChefIsNotFound()        // accept(B's meal, as A) -> 404 PLAN_REQUEST_NOT_FOUND
@Test void acceptMovesTheMealAndSettles()        // moveMeal(WAITING_CHEF, ACCEPTED) called; all accepted -> markReadyToPay(now+24h)
@Test void acceptWithoutRoomIsRefused()          // hasRoom false -> CHEF_FULL; moveMeal never called
@Test void answeringAnAnsweredMealIsRefused()    // meal ACCEPTED -> MEAL_ALREADY_ANSWERED; and: moveMeal returns false -> MEAL_ALREADY_ANSWERED
@Test void firstRejectWaitsForAReplacement()     // moveMeal(WAITING_CHEF, REJECTED, now+24h); request not closed
@Test void rejectOfAReplacementMealEndsTheRequest() // replacementUsed=true -> closeRequest(REJECTED, "CHEF_REJECTED")
@Test void actionsOnAClosedRequestAreRefused()   // status CANCELLED -> REQUEST_CLOSED
@Test void bucketIsToAnswerWhileAMealWaits()     // WAITING_CHEF -> TO_ANSWER; all own ACCEPTED and request WAITING -> WAITING_OTHERS; request REJECTED -> CLOSED
@Test void customerNotAllowedOnChefRoutes()      // role CUSTOMER -> 403
```

`ChefPlanRequestControllerTest`: routes need a token (`401`), accept passes ids through (`200`).

- [ ] **Step 2: Run** `mvn -B -f services/subscription-service/pom.xml test -Dtest='CustomPlanChefServiceTest,ChefPlanRequestControllerTest'` — Expected: compilation failure.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: all pass.
- [ ] **Step 5: Commit** — `feat(subscription): chefs list, accept and reject custom plan meals`

---

### Task 7: Suggest another dish or a free slot; customer answers; replace a chef

**Files:**
- Modify: `custom/CustomPlanChefService.java`, `custom/ChefPlanRequestController.java`, `custom/CustomPlanRequestService.java`, `custom/CustomerPlanRequestController.java`, `custom/CustomPlanModels.java`
- Test: extend `CustomPlanChefServiceTest`, `CustomPlanRequestServiceTest`

**Interfaces:**
- Produces request records: `SuggestRequest(UUID menuItemId, Integer isoDayOfWeek, String mealSlotCode, String note)`, `SuggestionAnswerRequest(String answer)` with `ACCEPT` or `DECLINE`, `ReplaceChefRequest(UUID chefIdentityId, UUID menuItemId, Integer quantity)`, and `WeekSlotResponse(int isoDayOfWeek, String mealSlotCode, String state)`.
- Produces chef methods: `List<WeekSlotResponse> week(UUID requestId, UUID mealId, CurrentUser chef)` (18 entries, days 1-6 x 3 slots); `ChefPlanRequestResponse suggest(UUID requestId, UUID mealId, SuggestRequest request, CurrentUser chef)`.
- Produces customer methods: `PlanRequestResponse answerSuggestion(UUID requestId, UUID mealId, SuggestionAnswerRequest request, CurrentUser user)`, `PlanRequestResponse replaceChef(UUID requestId, UUID mealId, ReplaceChefRequest request, CurrentUser user)`.
- Produces routes: chef `GET /{requestId}/meals/{mealId}/week`, `POST /{requestId}/meals/{mealId}/suggest`; customer `POST /{requestId}/meals/{mealId}/suggestion/answer`, `POST /{requestId}/meals/{mealId}/replace`.

Rules:
- `week`: `slotState(...)` per slot. A `FREE` slot where the chef has no room (`hasRoom` with the meal's dish and quantity) is reported as `TAKEN`.
- `suggest` (this task: target slot `FREE`, or no slot change): `requireMaySuggest`; at least one of dish or slot → else `400 EMPTY_SUGGESTION`; slot given must differ from the current one and be `FREE` with room → else `409 SLOT_NOT_AVAILABLE`; dish given must differ from the current one and pass `requireSellableOwnedItem(dish, thisChef)` (errors mapped as in Task 5); note trimmed, max 200 → else `400 NOTE_TOO_LONG`. Then `insertSuggestion(...)` with the catalog's name and price, `markSuggestionUsed`, `moveMeal(WAITING_CHEF → SUGGESTED, now + customerAnswerHours)`, event `MEAL_SUGGESTED`.
- `answerSuggestion` for a non-swap suggestion: meal must be `SUGGESTED` with an open suggestion → else `409 NO_OPEN_SUGGESTION`. `ACCEPT`: re-check the slot is still free → else `409 SLOT_NOT_AVAILABLE`; `applyDish` and/or `applySlot`; suggestion → `ACCEPTED`; meal `SUGGESTED → ACCEPTED`; event `SUGGESTION_ACCEPTED`; `settle`. `DECLINE` on a non-swap suggestion → `400 DECLINE_NOT_ALLOWED` ("Accept the change, choose another chef, or cancel the request").
- `replaceChef`: `requireMayReplace(meal)`; validate the new chef and dish exactly as Task 5 steps 5-6 for the meal's day and slot; the new chef may be the same chef only with a different dish → else `400 SAME_MEAL`. Old meal → `REPLACED`, its open suggestion → `DECLINED`; `insertMeal(..., answerBy = now + chefAnswerHours, replacementUsed = true, replacesMealId = old)`; event `MEAL_REPLACED`.

- [ ] **Step 1: Write the failing tests**

```java
// CustomPlanChefServiceTest
@Test void suggestADishStoresCatalogNameAndPrice()   // insertSuggestion(mealId, dish, "Veg Biryani", 120.00, null, null, null, note); meal -> SUGGESTED, answerBy now+24h
@Test void suggestAFreeSlotIsStored()                // (null dish, day 4, DINNER)
@Test void suggestATakenSlotIsRefusedHere()          // slot held by another chef and not swappable -> SLOT_NOT_AVAILABLE
@Test void emptySuggestionIsRefused()                // EMPTY_SUGGESTION
@Test void secondSuggestionIsRefused()               // suggestionUsed -> SUGGESTION_ALREADY_USED
@Test void weekHasEighteenSlotsWithStates()          // size 18; own slot CURRENT; free slot without room reported TAKEN
// CustomPlanRequestServiceTest
@Test void acceptingADishSuggestionRepricesTheMeal() // applyDish(.., 120.00); meal -> ACCEPTED; response.weeklyPrice changed by +30.00
@Test void acceptingASlotSuggestionMovesTheMeal()    // applySlot(mealId, 4, "DINNER")
@Test void decliningADishSuggestionIsRefused()       // DECLINE_NOT_ALLOWED
@Test void replacingAfterARejectCreatesANewWaitingMeal() // old -> REPLACED; insertMeal with replacementUsed=true, replacesMealId=old
@Test void replacingASuggestedMealUsesTheOneChance() // same, from SUGGESTED; open suggestion -> DECLINED
@Test void secondReplacementIsRefused()              // replacementUsed -> REPLACEMENT_ALREADY_USED
@Test void replacementChefIsValidatedLikeANewMeal()  // out of range -> CHEF_OUT_OF_RANGE; full -> CHEF_FULL
```

- [ ] **Step 2: Run** `mvn -B -f services/subscription-service/pom.xml test -Dtest='CustomPlanChefServiceTest,CustomPlanRequestServiceTest'` — Expected: new tests fail to compile.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: all pass.
- [ ] **Step 5: Commit** — `feat(subscription): dish and free-slot suggestions, customer answers, chef replacement`

---

### Task 8: Swap with another chef's slot

**Files:**
- Create: `custom/CustomPlanSwapService.java`
- Modify: `custom/CustomPlanChefService.java`, `custom/ChefPlanRequestController.java`, `custom/CustomPlanRequestService.java`
- Test: `custom/CustomPlanSwapServiceTest.java`

**Interfaces:**
- Consumes: Tasks 2-7.
- Produces in `CustomPlanSwapService` (package-visible methods, all called with the request already locked):
  - `UUID propose(RequestRow request, MealRow asking, MealRow target, UUID suggestedMenuItemId, String itemName, BigDecimal unitPrice, String note)` — asking chef must have room on the target's day and slot → else `409 SLOT_NOT_AVAILABLE`; stores a suggestion with `swapWithMealId = target.id`, the target's day and slot; asking meal `WAITING_CHEF → SUGGESTED`.
  - `void customerAnswered(RequestRow request, MealRow asking, SuggestionRow swap, boolean agreed)` — `agreed = false` → `declined(...)`. `agreed = true`: target must still be swappable (`WAITING_CHEF` or `ACCEPTED`) → else `declined(...)`; suggestion `WAITING_CUSTOMER → WAITING_OTHER_CHEF`; asking meal `SUGGESTED → SWAP_ASKED` with `answerBy = now + chefAnswerHours`; when the target is `WAITING_CHEF` its `answerBy` is set to the same time.
  - `void otherChefAnswered(RequestRow request, SuggestionRow swap, boolean yes, UUID otherChef)` — the caller must be the target meal's chef → else `404`. `yes`: target chef must have room on the asking meal's original day and slot → else `409 CHEF_FULL`; exchange the two meals' day and slot (`applySlot` twice); apply a suggested dish to the asking meal when the suggestion carries one; both meals → `ACCEPTED`; suggestion → `ACCEPTED`; events `SWAP_ACCEPTED`; `settle`. `no`: `declined(...)`; when the target meal was `WAITING_CHEF` its `answerBy` becomes `now + chefAnswerHours`.
  - `void declined(RequestRow request, MealRow asking, SuggestionRow swap)` — suggestion → `DECLINED`; asking meal back to `WAITING_CHEF` with `answerBy = now + chefAnswerHours` (it keeps `suggestionUsed = true`, so the chef can only accept or reject); event `SWAP_DECLINED`.
  - `void targetChanged(RequestRow request, MealRow target)` — when a meal that is the target of an open swap leaves `WAITING_CHEF`/`ACCEPTED` (rejected or replaced), call `declined(...)` for that swap.
- Changes: `CustomPlanChefService.suggest` routes a `SWAPPABLE` target slot to `propose`; `chefRejected` and `CustomPlanRequestService.replaceChef` call `targetChanged`; `answerSuggestion` routes a swap suggestion to `customerAnswered` (`ACCEPT` = agreed, `DECLINE` = not agreed); `requireChefMayAnswer` receives `true` for a target meal whose swap is `WAITING_OTHER_CHEF`; `ChefPlanRequestResponse.swapQuestions` is filled for the target chef; a swap waiting for the chef puts the request in bucket `TO_ANSWER`.
- Produces route: chef `POST /{requestId}/swaps/{suggestionId}/answer` with body `{"answer":"YES"|"NO"}` → `ChefPlanRequestResponse`.

On the other chef's "no" to a swap on a still-waiting meal, their deadline restarts at `chefAnswerHours` from the "no" (spec section 4, swap rules).

- [ ] **Step 1: Write the failing tests** (`CustomPlanSwapServiceTest`):

```java
@Test void proposingASwapWaitsForTheCustomer()        // suggestion with swapWithMealId = target; asking -> SUGGESTED; target untouched
@Test void customerNoSendsTheAskingChefBackToAcceptOrReject() // suggestion DECLINED; asking -> WAITING_CHEF, answerBy now+24h
@Test void customerYesAsksTheOtherChef()              // suggestion WAITING_OTHER_CHEF; asking -> SWAP_ASKED; a WAITING_CHEF target gets the same answerBy
@Test void otherChefYesExchangesTheSlots()            // applySlot(asking, targetDay, targetSlot) and applySlot(target, askingDay, askingSlot); both ACCEPTED; settle called
@Test void otherChefYesOnAWaitingMealAlsoAcceptsIt()  // target was WAITING_CHEF -> ACCEPTED
@Test void otherChefNoKeepsTheirMealAndRestartsTheirClock() // target stays WAITING_CHEF with answerBy now+24h; asking -> WAITING_CHEF
@Test void otherChefYesWithoutRoomIsRefused()         // hasRoom false -> CHEF_FULL; nothing moved
@Test void onlyTheTargetChefMayAnswerTheSwap()        // another chef -> 404
@Test void swapIsDeclinedWhenTheTargetStopsBeingSwappable() // target REJECTED before customer answers: customerAnswered(agreed=true) declines; and targetChanged() declines an open swap
@Test void aMealInAnOpenSwapCannotBeAnsweredDirectly()// target chef calls accept while swap WAITING_OTHER_CHEF -> SWAP_QUESTION_OPEN
@Test void swapWithADishChangeAppliesTheDish()        // suggestion carries a dish: applyDish on the asking meal at yes
```

- [ ] **Step 2: Run** `mvn -B -f services/subscription-service/pom.xml test -Dtest=CustomPlanSwapServiceTest` — Expected: compilation failure.
- [ ] **Step 3: Implement**, then re-run Tasks 6-7 tests: `-Dtest='CustomPlan*Test'`.
- [ ] **Step 4: Expected:** all pass.
- [ ] **Step 5: Commit** — `feat(subscription): chefs can ask to swap slots in a custom plan request`

---

### Task 9: Deadlines

**Files:**
- Create: `custom/CustomPlanDeadlineService.java`, `custom/CustomPlanDeadlineWorker.java`
- Test: `custom/CustomPlanDeadlineServiceTest.java`, `custom/CustomPlanDeadlineDatabaseTest.java`

**Interfaces:**
- Consumes: `overdueMeals`, `overduePayments`, `lockRequest`, `closeRequest` (Task 3); `chefRejected` (Task 6); `declined` (Task 8); `onOverdue` (Task 2).
- Produces: `int settleOverdue(Instant now)` — returns the number of things it changed. Batch of 50 meals and 50 payments per run. Each item in its own transaction; one failure is logged and does not stop the rest.
- Produces: `CustomPlanDeadlineWorker` — `@ConditionalOnProperty(prefix = "craves.subscription.custom-plans", name = "deadline-sweep-enabled", havingValue = "true")`, `@Scheduled(scheduler = "taskScheduler", initialDelayString = "${craves.subscription.custom-plans.deadline-sweep-initial-delay-ms:60000}", fixedDelayString = "${craves.subscription.custom-plans.deadline-sweep-fixed-delay-ms:60000}")`, calling `settleOverdue(Instant.now())`. Same shape as `DayCreditDeadlineWorker`.

Per overdue meal (after locking its request and re-reading the meal; skip when it is no longer overdue or the request is closed):
- `CHEF_TIMEOUT` → `chefRejected(request, meal, null, "SYSTEM")`.
- `CUSTOMER_TIMEOUT` → `closeRequest(EXPIRED, "CUSTOMER_TIMEOUT")`.
- `SWAP_TIMEOUT` → `declined(request, meal, swap)`; a `WAITING_CHEF` target gets `answerBy = now + chefAnswerHours`.
- `REPLACEMENT_TIMEOUT` → `closeRequest(REJECTED, "CHEF_REJECTED")`.

Per overdue payment → `closeRequest(EXPIRED, "PAYMENT_TIMEOUT")`.

Also in each run, before the above: every live meal of an open request whose chef no longer has an active kitchen (`kitchenOf` empty) and whose status is `WAITING_CHEF` or `ACCEPTED` is treated as rejected by the chef (`chefRejected(..., "SYSTEM")`, event detail `KITCHEN_INACTIVE`). A dish taken off sale is caught at accept (Task 6), at suggestion and replacement (Task 7), and at payment (release 2); it is not polled here.

- [ ] **Step 1: Write the failing tests**

`CustomPlanDeadlineServiceTest` (Mockito): `lateChefCountsAsReject`; `lateCustomerEndsTheRequestAsExpired` (`closeRequest(EXPIRED, "CUSTOMER_TIMEOUT")`); `lateSwapAnswerCountsAsNo`; `unusedReplacementChanceRejectsTheRequest`; `latePaymentExpiresTheRequest`; `inactiveKitchenCountsAsReject`; `oneFailureDoesNotStopTheBatch` (first item throws, second still processed, return value 1).

`CustomPlanDeadlineDatabaseTest`: `sweepTwiceChangesNothingTheSecondTime` — one request with one overdue `WAITING_CHEF` meal; first `settleOverdue` returns 1 and the meal is `REJECTED`; second call at the same `now` returns 0 and the event table still has exactly one `MEAL_REJECTED` row.

- [ ] **Step 2: Run** `mvn -B -f services/subscription-service/pom.xml test -Dtest='CustomPlanDeadline*Test'` — Expected: compilation failure.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: all pass, database test not skipped.
- [ ] **Step 5: Commit** — `feat(subscription): custom plan request deadlines`

---

### Task 10: Notices

**Files:**
- Create: `custom/CustomPlanNotifier.java`
- Modify: `src/main/resources/application.yml` (new `craves.notification` block), the three services (call the notifier after each state change, outside the decision logic)
- Test: `custom/CustomPlanNotifierTest.java`; one added assertion per service test listed below

**Interfaces:**
- Consumes: notification-service `POST {base-url}/internal/v1/notifications` with header `X-Craves-Internal-Key` and body fields `requestKey, sourceService, eventType, userId, userRole, channel, templateCode, address, title, body, targetType, targetId, payload, priority` (see `services/order-service/.../NotificationInternalClient.java` for a working caller; mirror its `sendSafely`).
- Config: `craves.notification.base-url: ${CRAVES_NOTIFICATION_INTERNAL_BASE_URL:}`, `craves.notification.access-value: ${CRAVES_NOTIFICATION_INTERNAL_KEY:}`. Empty base URL = notices are skipped silently.
- Produces `CustomPlanNotifier` methods, each sending one `IN_APP` notice with `sourceService = "subscription-service"`, `targetType = "PLAN_REQUEST"`, `targetId = requestId`, `priority = 3`, and a `requestKey` that is unique per event (`<event>-<requestId>-<mealId or suggestionId>`), so a retry never duplicates:

| Method | To | eventType | Title | Body |
|---|---|---|---|---|
| `newRequest(requestId, chef, firstName, mealCount)` | each chef | `PLAN_REQUEST_NEW` | New plan request | `<firstName> asks you to cook <n> meal(s) a week. Answer within 24 hours.` |
| `mealAccepted(requestId, customer, kitchenName)` | customer | `PLAN_REQUEST_MEAL_ACCEPTED` | A chef accepted | `<kitchenName> accepted their meal in your plan.` |
| `needsYourAnswer(requestId, customer, kitchenName)` | customer | `PLAN_REQUEST_NEEDS_ANSWER` | A chef needs your answer | `<kitchenName> suggests a change to your plan. Answer within 24 hours.` |
| `chefSaidNo(requestId, customer, kitchenName)` | customer | `PLAN_REQUEST_MEAL_REJECTED` | A chef cannot take a meal | `<kitchenName> said no. Pick another chef within 24 hours or the request ends.` |
| `swapQuestion(requestId, chef, firstName)` | target chef | `PLAN_REQUEST_SWAP_QUESTION` | Swap question | `<firstName> asks if you can cook on another day. Answer within 24 hours.` |
| `readyToPay(requestId, customer)` | customer | `PLAN_REQUEST_READY_TO_PAY` | All chefs accepted | `Your plan is ready. Pick a start date and pay within 24 hours.` |
| `requestClosed(requestId, recipient, role, closeReason)` | customer and every chef | `PLAN_REQUEST_CLOSED` | Plan request ended | by reason: `CHEF_REJECTED` "A chef could not take a meal, so this request ended." / `CUSTOMER_CANCELLED` "The customer cancelled this request." (to the customer: "You cancelled this request.") / `CUSTOMER_TIMEOUT` "This request ended because an answer was not given in time." / `PAYMENT_TIMEOUT` "This request ended because it was not paid in time." |

  The hours in the bodies come from `CustomPlanProperties`, not the literal 24. `templateCode` = `<eventType>_IN_APP`.

- [ ] **Step 1: Write the failing tests**

`CustomPlanNotifierTest` (use `MockRestServiceServer` bound to the `RestClient.Builder`): `sendsAnInAppNoticeWithTheInternalKey` (path, header, `$.channel == "IN_APP"`, `$.eventType == "PLAN_REQUEST_NEW"`, `$.userRole == "CHEF"`); `noticeFailureDoesNotFailTheAction` (server answers 500: the method returns normally); `emptyBaseUrlSendsNothing`.

Add to existing service tests: after `create` → `newRequest` once per distinct chef; after `accept` → `mealAccepted`, and `readyToPay` when it settles; after first `reject` → `chefSaidNo`; after `suggest` → `needsYourAnswer`; after `customerAnswered(agreed=true)` → `swapQuestion`; after any `closeRequest` → `requestClosed` to the customer and each chef in `chefsOf(requestId)`.

- [ ] **Step 2: Run** `mvn -B -f services/subscription-service/pom.xml test -Dtest='CustomPlan*Test'` — Expected: new tests fail.
- [ ] **Step 3: Implement.** Notices are sent after the transaction's writes, and a notice failure is logged with the request id only (no names).
- [ ] **Step 4: Run** the same command — Expected: all pass.
- [ ] **Step 5: Commit** — `feat(subscription): in-app notices for custom plan requests`

---

### Task 11: Whole-service check and hand-over notes

**Files:**
- Modify: `services/subscription-service/README.md` (new section "Custom plan requests")

- [ ] **Step 1: Write the README section**: what the feature is in three lines; the five new environment variables with defaults (`CRAVES_SUBSCRIPTION_CUSTOM_PLANS_ENABLED`, `..._CHEF_ANSWER_HOURS`, `..._CUSTOMER_ANSWER_HOURS`, `..._PAY_HOURS`, `..._SWEEP_ENABLED`) plus `CRAVES_NOTIFICATION_INTERNAL_BASE_URL` and `CRAVES_NOTIFICATION_INTERNAL_KEY`; the full list of new routes (8 customer including config, 7 chef) for whoever publishes them on the production gateway; the note "Release 1 stops at READY_TO_PAY; payment is release 2. Keep the switch off in production until release 2 and the app are out."
- [ ] **Step 2: Run the whole service suite** with the database env set: `mvn -B -f services/subscription-service/pom.xml clean verify`
  Expected: BUILD SUCCESS; no test that existed before this branch fails; none of the new database tests is reported as skipped.
- [ ] **Step 3: Start the service locally with the switch off** and call `GET /api/v1/subscriptions/plan-requests/config` with a valid token: expect `{"enabled":false,...}`; call `GET /api/v1/subscriptions/plan-requests/mine`: expect `404 CUSTOM_PLANS_DISABLED`. If no local token is available, say so in the hand-over instead of claiming this step.
- [ ] **Step 4: Commit** — `docs(subscription): custom plan requests, settings and routes`

---

## Not in this plan

- Creating private plans and subscriptions, the group payment, start date, group pause and cancel: release 2.
- App screens: releases 3 and 4.
- Publishing routes on the production gateway and deploying: done with the owner after review.
