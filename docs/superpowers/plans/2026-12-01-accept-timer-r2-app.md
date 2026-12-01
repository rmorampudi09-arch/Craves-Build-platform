# Chef accept timer, release 2 (app 1.36.21) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The customer sees a countdown while the chef decides, a red last-chance phase, and a clear "order cancelled, refund in progress" screen after a time-out; the chef sees the same countdown with a last-chance state that rings and vibrates, a notice for a missed order and a "Missed" label. On a server that does not send the new data the app behaves exactly as 1.36.20.

**Architecture:** One shared pure module turns the server's `chefAcceptance` object into phases and a clock offset. The customer order parser and the two chef order parsers read that object tolerantly. Existing screens gain small components; no new screens, no new routes.

**Tech Stack:** React Native 0.85, TypeScript, react-query, zod (customer parser), jest + react-test-renderer. From `C:\madv\apps\mobile`: `npx jest <path>`, `npx tsc --noEmit`, `npx eslint <files>`.

**Spec:** `docs/superpowers/specs/2026-12-01-accept-timer-design.md` sections 6.2 and 6.3, and the screens at https://claude.ai/artifact/L514hCFUVHQxbS1w2QEZir. Where the spec still says `chefAcceptanceLastChanceAt`, the real field is `chefAcceptance.lastChanceAt` (see Server contract).

**Workspace:** `C:\madv`, branch `feat/timer-and-custom-plans-app` (already created from app 1.36.20, commit 89da867b5). App root `C:\madv\apps\mobile`; paths below are relative to `apps/mobile/src` unless they start with `android/` or `docs/`.

## Server contract (order-service on main since PR #722)

On every order response, for customer and chef, optionally:

```json
"chefAcceptance": {"requestedAt": "2026-12-01T10:00:00Z", "expiresAt": "2026-12-01T10:05:30Z", "lastChanceAt": "2026-12-01T10:05:00Z", "serverTime": "2026-12-01T10:00:28.123Z"}
```

- Waiting for the chef: `requestedAt`, `expiresAt`, `serverTime`; `lastChanceAt` only when the server runs a last-chance phase.
- After a decline or a time-out, and kept through the refund statuses: `requestedAt`, `expiresAt`, optional `lastChanceAt`, and `rejectionCode` = `"CHEF_ACCEPTANCE_TIMEOUT"` or `"CHEF_DECLINED"`; no `serverTime`.
- Older servers, and other statuses: the key is absent.
- Meal plan orders also carry it. They have `checkoutId: null` and must NOT show the countdown.
- The chef view still has the older top-level `chefAcceptanceExpiresAt`.

## Global Constraints

- Without `chefAcceptance` in the response every screen renders and behaves exactly as in 1.36.20 (same texts, same polling, same timer).
- A malformed `chefAcceptance` never drops or breaks an order: it is read as absent.
- No hard-coded 5 minutes or 30 seconds: every number shown comes from the three times.
- Countdowns use server time: offset = `Date.parse(serverTime) - Date.now()` taken once when the response is parsed; remaining = deadline - (`Date.now()` + offset). Without `serverTime` the offset is 0.
- At or past the deadline, while the order is still waiting: show `Checking with the kitchen…`, never a negative or frozen time.
- Customer countdown only for orders with a `checkoutId`.
- Exact copy is fixed by this plan; do not reword.
- Follow `apps/mobile/AGENTS.md`: change only what a task names; do not touch backend, API clients' routes, auth, payments, cart or order rules; Razorpay stays.
- Version: `android/app/build.gradle` versionCode `121`, versionName `"1.36.21"`; `CHEF_APP_VERSION` and `CUSTOMER_APP_VERSION` = `'1.36.21'`; a `KUSHIRAVI_VERSION.md` entry (Task 9).
- Commit after every task, on the branch, no push. Do not build an APK in this plan.

## Review Focus

1. A server without the feature (key absent). Expected: identical to 1.36.20. Pinned in Task 2 (`orderWithoutChefAcceptanceParsesAsBefore`), Task 3 (`pendingWithoutTimesKeepsTodaysText`), Task 6 (`withoutAcceptanceItRendersTodaysTimer`).
2. A wrong phone clock (minutes off). Expected: the countdown still matches the server. Pinned in Task 1 (`remainingUsesTheServerClock`).
3. A malformed object (`expiresAt` not a date, `chefAcceptance: "x"`, `null`). Expected: order still shown, no countdown. Pinned in Task 1 (`junkIsReadAsAbsent`) and Task 2 (`malformedChefAcceptanceDoesNotDropTheOrder`).
4. The deadline passes while the screen is open and the status has not changed yet. Expected: "Checking with the kitchen…", polling continues. Pinned in Task 1 (`pastTheDeadlineIsChecking`) and Task 4 (`atZeroItShowsCheckingWithTheKitchen`).
5. The last-chance alarm must stop: when the chef answers, when the time ends, when the app goes to the background. Pinned in Task 7 (`alarmStopsWhenNoOrderIsInItsLastChance`).

---

### Task 1: Shared acceptance model

**Files:**
- Create: `shared/chefAcceptance/chefAcceptance.ts`
- Test: `shared/chefAcceptance/chefAcceptance.test.ts`

**Interfaces (produces):**

```ts
export type ChefRejectionCode = 'CHEF_ACCEPTANCE_TIMEOUT' | 'CHEF_DECLINED';
export interface ChefAcceptance {
  requestedAt: string | null;
  expiresAt: string | null;
  lastChanceAt: string | null;
  rejectionCode: ChefRejectionCode | null;
  /** Server clock minus phone clock, taken when the response was parsed. 0 when the server sent no time. */
  clockOffsetMs: number;
}
export type AcceptancePhase = 'WINDOW' | 'LAST_CHANCE' | 'CHECKING';
export interface AcceptanceCountdown {
  phase: AcceptancePhase;
  remainingMs: number;      // to the end of the current phase; 0 when CHECKING
  phaseTotalMs: number | null; // length of the current phase, null when the start is unknown
  windowMs: number | null;  // requestedAt -> lastChanceAt (or expiresAt when there is no last chance)
  lastChanceMs: number;     // lastChanceAt -> expiresAt, 0 when there is no last chance
}
export function parseChefAcceptance(raw: unknown, receivedAtMs: number): ChefAcceptance | null;
export function acceptanceCountdown(acceptance: ChefAcceptance | null | undefined, nowMs: number): AcceptanceCountdown | null;
export function formatCountdown(ms: number): string;          // 272000 -> "4:32"; 24000 -> "0:24"; rounds up to the second
export function wholeMinutes(ms: number): number;             // 300000 -> 5; rounds to nearest, minimum 1
export function wholeSeconds(ms: number): number;             // 30000 -> 30
export function durationWords(ms: number): string;            // 330000 -> "5 minutes 30 seconds"; 300000 -> "5 minutes"; 60000 -> "1 minute"; 45000 -> "45 seconds"
export function isTimedOut(acceptance: ChefAcceptance | null | undefined): boolean; // rejectionCode === 'CHEF_ACCEPTANCE_TIMEOUT'
```

Rules:
- `parseChefAcceptance` returns `null` unless `raw` is a plain object with at least a parseable `expiresAt` or a known `rejectionCode`. Each time is kept only if `Date.parse` succeeds; an unknown `rejectionCode` becomes `null`; `lastChanceAt` is dropped unless it lies strictly between `requestedAt` (when known) and `expiresAt`. `clockOffsetMs = Date.parse(serverTime) - receivedAtMs` when `serverTime` parses, else `0`.
- `acceptanceCountdown` returns `null` when `acceptance` is null, has no `expiresAt`, or has a `rejectionCode`. Server now = `nowMs + clockOffsetMs`. Before `lastChanceAt` → `WINDOW` (remaining to `lastChanceAt`); with no `lastChanceAt`, `WINDOW` runs to `expiresAt`; between `lastChanceAt` and `expiresAt` → `LAST_CHANCE`; at or after `expiresAt` → `CHECKING` with `remainingMs` 0.

- [ ] **Step 1: Write the failing tests**

```ts
it('readsAllFourTimes')                 // offset = serverTime - receivedAt
it('junkIsReadAsAbsent')                // "x", null, 5, [], {expiresAt:'nope'} -> null
it('unknownRejectionCodeIsDropped')
it('lastChanceOutsideTheWindowIsDropped')
it('windowPhaseCountsToTheLastChance')  // 28 s after a 300+30 start: WINDOW, remaining 272000, windowMs 300000, lastChanceMs 30000, phaseTotalMs 300000
it('lastChancePhaseCountsToTheDeadline')// 306 s in: LAST_CHANCE, remaining 24000, phaseTotalMs 30000
it('pastTheDeadlineIsChecking')         // 331 s in: CHECKING, remaining 0
it('withoutALastChanceTheWindowRunsToTheDeadline')
it('remainingUsesTheServerClock')       // phone clock 3 minutes ahead (offset -180000): same remaining as with a correct clock
it('aRejectedOrderHasNoCountdown')
it('formatsCountdownsAndDurations')     // "4:32", "0:24", "0:00"; 5; 30; "5 minutes 30 seconds", "5 minutes", "1 minute", "45 seconds"
```

- [ ] **Step 2: Run** `npx jest src/shared/chefAcceptance` — Expected: fails (module missing).
- [ ] **Step 3: Implement** the module (pure, no React, no imports from features).
- [ ] **Step 4: Run** the same command — Expected: all pass.
- [ ] **Step 5: Commit** — `feat(app): shared chef acceptance countdown model`

---

### Task 2: Customer order carries the acceptance data

**Files:**
- Modify: `features/customerOrders/domain/customerOrderTypes.ts` (interface `CustomerOrder`, about lines 53-71)
- Modify: `features/customerOrders/api/customerOrdersApi.ts` (`orderSchema`, about lines 88-109)
- Modify (fixtures only, add `chefAcceptance: null`): every test that builds a full `CustomerOrder` literal (`CustomerOrderDetailScreen.test.tsx`, `customerOrdersModel.test.ts`, `customerOrdersPresentation.test.ts`, `customerOrdersApi.test.ts`, `customerOrderDetailApi.test.ts`, `api/customerOrderHistoryApi.test.ts`, `liveOrder/liveOrderModel.test.ts`, and any other that `npx tsc --noEmit` reports)
- Test: `features/customerOrders/customerOrderDetailApi.test.ts` (extend)

**Interfaces:**
- Consumes: `ChefAcceptance`, `parseChefAcceptance` (Task 1).
- Produces: `CustomerOrder.chefAcceptance: ChefAcceptance | null`.

In `orderSchema` add `chefAcceptance: z.unknown().optional().transform(value => parseChefAcceptance(value, Date.now()))`. It must never make `safeParse` fail.

- [ ] **Step 1: Write the failing tests** in `customerOrderDetailApi.test.ts` (use its `order(overrides)` factory):

```ts
it('orderWithoutChefAcceptanceParsesAsBefore')        // chefAcceptance === null, every other field as today
it('pendingOrderCarriesItsAcceptanceTimes')           // the JSON from "Server contract" -> expiresAt, lastChanceAt, requestedAt set, rejectionCode null
it('timedOutOrderCarriesItsCode')                     // {requestedAt, expiresAt, rejectionCode:'CHEF_ACCEPTANCE_TIMEOUT'}
it('malformedChefAcceptanceDoesNotDropTheOrder')      // chefAcceptance: 'x' and {expiresAt: 5} -> order parsed, chefAcceptance null
```

- [ ] **Step 2: Run** `npx jest src/features/customerOrders/customerOrderDetailApi.test.ts` — Expected: new tests fail.
- [ ] **Step 3: Implement**, then add `chefAcceptance: null` to the fixtures until `npx tsc --noEmit` is clean.
- [ ] **Step 4: Run** `npx jest src/features/customerOrders src/features/liveOrder` — Expected: all pass.
- [ ] **Step 5: Commit** — `feat(app): customer orders read the chef acceptance times`

---

### Task 3: Customer journey texts

**Files:**
- Modify: `features/customerOrders/presentation/customerOrderJourney.ts`
- Test: `features/customerOrders/presentation/customerOrderJourney.test.ts` (extend)

**Interfaces:**
- Signature becomes `getCustomerOrderJourney(order: Pick<CustomerOrder, 'status' | 'prepTimeMinutes' | 'chefAcceptance' | 'checkoutId'>, delivery: CustomerDeliveryStatus | null, nowMs: number = Date.now()): CustomerOrderJourney`. Callers that pass a whole order need no change.
- The `KITCHEN` variant gains `countdown: AcceptanceCountdown | null`. The `CLOSED` variant gains `timedOut: boolean`.

Rules:
- `PAID` / `CHEF_ACCEPTANCE_PENDING` with a `checkoutId` and a countdown (`acceptanceCountdown(order.chefAcceptance, nowMs)`):
  - `WINDOW`: title `Waiting for the chef`; detail `The chef has ${wholeMinutes(windowMs)} minutes to accept your order.` (singular `minute` when 1); when `windowMs` is null, today's detail `The chef will confirm your order shortly.`
  - `LAST_CHANCE`: title `Still waiting`; detail `The chef gets a last ${wholeSeconds(lastChanceMs)} seconds to accept.`
  - `CHECKING`: title `Waiting for the chef`; detail `Checking with the kitchen…`
  - `countdown` set.
- Same statuses without a countdown or without a `checkoutId`: exactly today's result, `countdown: null`.
- `CHEF_REJECTED`, `REFUND_PENDING`, `REFUNDED` with `isTimedOut(order.chefAcceptance)`: `{kind: 'CLOSED', tone: 'danger', title: 'Order cancelled', detail: 'The chef did not accept in time.', timedOut: true}`.
- `REFUND_FAILED` keeps today's text with `timedOut` = `isTimedOut(...)`.
- Every other case: today's result, `timedOut: false`.

- [ ] **Step 1: Write the failing tests**

```ts
it('pendingWithoutTimesKeepsTodaysText')          // chefAcceptance null -> 'Waiting for the chef' / 'The chef will confirm your order shortly.', countdown null
it('pendingInTheWindowNamesTheMinutes')           // 300 + 30, 28 s in -> detail 'The chef has 5 minutes to accept your order.', countdown.phase 'WINDOW'
it('aOneMinuteWindowIsSingular')                  // 'The chef has 1 minute to accept your order.'
it('lastChanceSaysStillWaiting')                  // 'Still waiting' / 'The chef gets a last 30 seconds to accept.'
it('pastTheDeadlineSaysChecking')                 // 'Checking with the kitchen…'
it('mealPlanOrdersGetNoCountdown')                // checkoutId null -> today's text, countdown null
it('aTimeOutReadsOrderCancelled')                 // CHEF_REJECTED, REFUND_PENDING, REFUNDED with the time-out code
it('aDeclineKeepsChefDeclined')                   // CHEF_REJECTED with CHEF_DECLINED -> 'Chef declined', timedOut false
it('refundFailedKeepsItsText')                    // timedOut true, title 'Refund needs attention'
```

- [ ] **Step 2: Run** `npx jest src/features/customerOrders/presentation/customerOrderJourney.test.ts` — Expected: new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/features/customerOrders` and `npx tsc --noEmit` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): customer order texts for the accept countdown and a time-out`

---

### Task 4: Customer Order details screen

**Files:**
- Create: `features/customerOrders/components/AcceptanceCountdownRow.tsx`, `features/customerOrders/components/TimedOutPanel.tsx`
- Modify: `features/customerOrders/screens/CustomerOrderDetailScreen.tsx` (journey call about line 335, polling effect about lines 255-264, `KitchenSteps` about lines 144-197, map/steps block about lines 552-583, chef note row about lines 685-693)
- Modify: `features/customerOrders/presentation/customerOrderTrackingPresentation.ts` (add one constant)
- Test: `features/customerOrders/screens/CustomerOrderDetailScreen.test.tsx` (extend), `features/customerOrders/components/AcceptanceCountdownRow.test.tsx`

**Interfaces:**
- Produces: `export const CUSTOMER_ACCEPTANCE_POLL_INTERVAL_MS = 5_000;`
- `AcceptanceCountdownRow({countdown}: {countdown: AcceptanceCountdown})`: one row for the steps card. `WINDOW`: number `formatCountdown(remainingMs)` + label `left for the chef to accept`, bar filled `remainingMs / phaseTotalMs` in `colors.textPrimary` (no bar when `phaseTotalMs` is null). `LAST_CHANCE`: number in `colors.error` + label `last chance for the chef`, bar in `colors.error` on `colors.errorSoft`. `CHECKING`: text `Checking with the kitchen…`, no number, no bar. Root has `accessibilityRole="timer"` and a spoken label such as `4 minutes 32 seconds left for the chef to accept`.
- `TimedOutPanel({status, total, onFindKitchen}: {status: CustomerOrderStatus; total: string; onFindKitchen: () => void})`: the steps card with first step `No answer` (red circle, `close` icon) and the other two steps inactive; below a divider one block by status: `CHEF_REJECTED` or `REFUND_PENDING` → `Refund in progress` / `${total} is going back to the way you paid.`; `REFUNDED` → `Refunded` / `${total} has gone back to the way you paid.`; `REFUND_FAILED` → `Refund needs attention` / `Tap Help and we will sort it out.`; then a primary `Button` labelled `Find another kitchen`.

Screen changes:
- A 1-second tick only while `journey.kind === 'KITCHEN' && journey.countdown`; pass that time to `getCustomerOrderJourney`.
- Polling: when `journey.countdown` is set use `CUSTOMER_ACCEPTANCE_POLL_INTERVAL_MS`, otherwise today's interval. Nothing else in the effect changes.
- `KitchenSteps` gets an optional `countdown`; when present render `AcceptanceCountdownRow` under the steps inside the same panel, and the pill text becomes `No answer in time? You get a full refund.` (`WINDOW`, `CHECKING`) or `No answer: the order is cancelled and fully refunded.` (`LAST_CHANCE`). Without a countdown the panel and pill are exactly today's.
- When `journey.kind === 'CLOSED' && journey.timedOut`: render `TimedOutPanel` where the map/steps block is (it is hidden for `CLOSED` today). `onFindKitchen` = `navigation.getParent<NavigationProp<CustomerTabParamList>>()?.navigate('Home')`. `total` = the grand total formatted with the helper the screen already uses for the Total row.
- Hide the "Note from the chef" card when `journey.kind === 'CLOSED' && journey.timedOut` (the note there is the system's time-out line, not the chef's words).

- [ ] **Step 1: Write the failing tests**

```ts
// AcceptanceCountdownRow.test.tsx
it('showsTheTimeLeftInTheWindow')        // texts contain '4:32' and 'left for the chef to accept'
it('showsTheLastChance')                 // '0:24' and 'last chance for the chef'
it('atZeroItShowsCheckingWithTheKitchen')// 'Checking with the kitchen…', no '0:00'
// CustomerOrderDetailScreen.test.tsx
it('aWaitingOrderShowsTheCountdownAndTheRefundPill')
it('aWaitingOrderWithoutTimesLooksLikeToday')      // 'The chef will confirm your order shortly.', 'Live map opens once your order is picked up', no countdown row
it('theLastChanceTurnsTheTitleToStillWaiting')
it('aTimedOutOrderShowsTheRefundBlockAndFindAnotherKitchen') // 'Order cancelled', 'No answer', 'Refund in progress', button pressed -> navigate('Home'); no 'Note from the chef'
it('aDeclinedOrderStillShowsTheChefNote')
it('pollsEveryFiveSecondsWhileTheCountdownRuns')   // jest fake timers: refetch called after 5000 ms, not before
```

- [ ] **Step 2: Run** `npx jest src/features/customerOrders/screens/CustomerOrderDetailScreen.test.tsx src/features/customerOrders/components/AcceptanceCountdownRow.test.tsx` — Expected: new tests fail.
- [ ] **Step 3: Implement.** Use the tokens and text styles the screen already uses (`iosType`, `colors`, `spacing`, `radius`); match the look on the canvas boards "New 1", "New 2", "New 3".
- [ ] **Step 4: Run** `npx jest src/features/customerOrders` and `npx tsc --noEmit` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): accept countdown and time-out panel on customer order details`

---

### Task 5: Chef orders carry the acceptance data

**Files:**
- Modify: `features/chefShell/api/chefOperationalApi.ts` (`ChefOperationalOrder` about lines 62-87; `parseOptionalOrderFields` about lines 219-238)
- Modify: `features/chefOrders/api/chefOrderDetailApi.ts` (`ChefOrderDetail` about lines 61-82; `parseChefOrderDetail` about lines 313 and 334)
- Modify: `features/chefOrders/api/chefOrderHistoryApi.ts` (`toOperationalOrder` about lines 58-84)
- Test: `features/chefShell/api/chefOperationalApi.test.ts`, `features/chefOrders/api/chefOrderDetailApi.test.ts`, `features/chefOrders/api/chefOrderHistoryApi.test.ts` (extend)

**Interfaces:**
- Produces: optional `chefAcceptance?: ChefAcceptance` on `ChefOperationalOrder` and on `ChefOrderDetail`, filled by `parseOptionalOrderFields` with `parseChefAcceptance(order.chefAcceptance, Date.now())` and left out when null (same style as the other optional fields); `toOperationalOrder` copies it.

- [ ] **Step 1: Write the failing tests**: `liveOrderCarriesChefAcceptance`, `detailCarriesChefAcceptance`, `historyRowKeepsTheRejectionCode`, `malformedChefAcceptanceIsLeftOut` (order still parsed), `orderWithoutItHasNoKey` (property absent, not null).
- [ ] **Step 2: Run** `npx jest src/features/chefShell/api src/features/chefOrders/api` — Expected: new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `npx tsc --noEmit` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): chef orders read the chef acceptance times`

---

### Task 6: Chef countdown with phases

**Files:**
- Modify: `features/chefDashboard/components/RespondTimer.tsx`
- Modify: `features/chefDashboard/screens/ChefDashboardScreen.tsx` (pending card about lines 450-489), `features/chefOrders/screens/ChefOrdersScreen.tsx` (about lines 157-159), `features/chefOrders/screens/ChefOrderDetailScreen.tsx` (banner about lines 392-399)
- Modify: `features/chefShell/components/ui/OrderCard.tsx` (one optional prop)
- Modify: `features/chefOrders/domain/chefOrderEventReconciliation.ts` (`getChefOrderNearRealtimeIntervalMs`), `features/chefShell/state/ChefOperationalProvider.tsx` (its one call site)
- Test: `features/chefDashboard/components/RespondTimer.test.tsx` (new), `features/chefOrders/domain/chefOrderEventReconciliation.test.ts` (extend), the three screen tests (extend where they assert the timer)

**Interfaces:**
- `RespondTimer({expiresAt, createdAt, acceptance}: {expiresAt: string; createdAt?: string | null; acceptance?: ChefAcceptance})`.
  - Without `acceptance`, or when `acceptanceCountdown` is null: today's rendering, unchanged ("Respond in M:SS", today's colours, "Time to respond has passed").
  - With a countdown: `WINDOW` → number `formatCountdown(remainingMs)` large, label `left to accept`, bar; colour `colors.successText` while more than 2 minutes remain, `colors.warningText` otherwise. `LAST_CHANCE` → a `Badge` `Last ${wholeSeconds(lastChanceMs)} seconds` (tone `error`), number in `colors.flameRedAccessible`, label `then the order is cancelled`, red bar. `CHECKING` → today's "Time to respond has passed" row.
- Export from the same file `acceptanceHint(acceptance: ChefAcceptance | undefined, nowMs: number): string | null`: `WINDOW` with a last chance → `No answer in ${durationWords(windowMs)}: you get a last ${wholeSeconds(lastChanceMs)} seconds, then the order is cancelled and the customer refunded.`; `WINDOW` without a last chance → `No answer in ${durationWords(windowMs)}: the order is cancelled and the customer refunded.`; `LAST_CHANCE` → `The phone rings and vibrates until you answer.`; otherwise `null`.
- `OrderCard` gains `urgent?: boolean`: a 2 px `colors.error` border and `colors.errorSoft` background.
- `getChefOrderNearRealtimeIntervalMs({hasIdentity, isAppActive, failureCount, hasTimedDecision})`: new optional boolean; when true the base interval is `5_000` (new exported constant `CHEF_ORDER_DECISION_INTERVAL_MS`), same back-off rule, same `false` cases. The provider passes `true` when any order with status `CHEF_ACCEPTANCE_PENDING` has `chefAcceptance?.lastChanceAt`.

Screen wiring: pass `acceptance={order.chefAcceptance}` at the three `RespondTimer` call sites; render `acceptanceHint(...)` as a small secondary text under the Accept / Reject buttons on the Home card and in the detail banner (replacing "Accept or reject before the timer runs out." only when the hint is not null); set `urgent` on the Home card and the Orders-list card while the phase is `LAST_CHANCE`.

- [ ] **Step 1: Write the failing tests**

```ts
// RespondTimer.test.tsx
it('withoutAcceptanceItRendersTodaysTimer')     // 'Respond in 4:32'
it('inTheWindowItShowsTimeLeftToAccept')        // '4:32', 'left to accept'
it('inTheLastChanceItShowsTheBadge')            // 'Last 30 seconds', '0:24', 'then the order is cancelled'
it('theHintNamesTheRealDurations')              // 300 + 30 -> 'No answer in 5 minutes: you get a last 30 seconds, then the order is cancelled and the customer refunded.'
it('theHintWithoutALastChance')                 // 600 + 0 -> 'No answer in 10 minutes: the order is cancelled and the customer refunded.'
// chefOrderEventReconciliation.test.ts
it('pollsEveryFiveSecondsWhileATimedDecisionWaits')  // 5000, backoff still applies, false when not active
it('keepsThirtySecondsOtherwise')
```

- [ ] **Step 2: Run** `npx jest src/features/chefDashboard src/features/chefOrders` — Expected: new tests fail.
- [ ] **Step 3: Implement.** Match the canvas boards "New 4" and "New 5".
- [ ] **Step 4: Run** `npx jest src/features/chefDashboard src/features/chefOrders src/features/chefShell` and `npx tsc --noEmit` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): chef accept countdown with a last-chance state`

---

### Task 7: Ring and vibrate in the last chance

**Files:**
- Create: `shared/haptics/chefHaptics.ts`, `features/chefShell/state/useLastChanceAlarm.ts`
- Modify: `features/chefShell/state/ChefOperationalProvider.tsx` (call the hook once)
- Test: `features/chefShell/state/useLastChanceAlarm.test.tsx`, `shared/haptics/chefHaptics.test.ts`

**Interfaces:**
- `chefHaptics.lastChanceBeat(): void` — Android `Vibration.vibrate(400)`, iOS a warning notification haptic through the same lazy `expo-haptics` pattern as `shared/haptics/customerHaptics.ts`; never throws.
- `useLastChanceAlarm(orders: readonly ChefOperationalOrder[] | undefined, isAppActive: boolean): void` — while at least one order has status `CHEF_ACCEPTANCE_PENDING` and its countdown phase is `LAST_CHANCE`, and the app is active: every 3 seconds call `appSounds.play('chefNewOrder')` (it already respects the Sounds switch) and `chefHaptics.lastChanceBeat()`, starting at once. It re-checks the phase every second, so it starts when an order enters the last chance and stops when none is in it, when the app leaves the foreground, and on unmount.

- [ ] **Step 1: Write the failing tests** (jest fake timers, `appSounds` and `chefHaptics` mocked):

```ts
it('beatsAtOnceAndEveryThreeSecondsInTheLastChance')
it('doesNothingBeforeTheLastChance')
it('alarmStopsWhenNoOrderIsInItsLastChance')   // order accepted, or deadline passed -> no further beats
it('alarmStopsInTheBackground')
it('alarmStopsOnUnmount')
it('ordersOnTheOldTimingNeverRing')            // no chefAcceptance
```

- [ ] **Step 2: Run** `npx jest src/features/chefShell/state/useLastChanceAlarm.test.tsx src/shared/haptics` — Expected: fails (modules missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/features/chefShell src/shared` and `npx tsc --noEmit` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): the chef's phone rings and vibrates in the last chance`

---

### Task 8: Missed orders

**Files:**
- Modify: `features/chefOrders/domain/chefOrderFilters.ts` (`chefOrderChip`, about lines 112-114)
- Create: `features/chefDashboard/components/MissedOrderNotice.tsx`, `features/chefDashboard/state/missedOrderDismissals.ts`
- Modify: `features/chefDashboard/screens/ChefDashboardScreen.tsx` (above the "Needs you now" section)
- Test: `features/chefOrders/domain/chefOrderFilters.test.ts` (extend), `features/chefDashboard/components/MissedOrderNotice.test.tsx`, `features/chefDashboard/state/missedOrderDismissals.test.ts`

**Interfaces:**
- `chefOrderChip(order, now)`: when `isTimedOut(order.chefAcceptance)` return `{label: 'Missed', tone: 'cancelled'}` (before the existing overrides); otherwise unchanged. `chefOrderStatusChip(status)` is not changed.
- `missedOrderDismissals`: `load(): Promise<ReadonlySet<string>>`, `dismiss(orderId: string): Promise<void>`; AsyncStorage key `craves:chef-missed-dismissed:v1`, keeps the 50 most recent ids, never throws.
- `MissedOrderNotice({order, onOpen, onDismiss}: {order: ChefOperationalOrder; onOpen: () => void; onDismiss: () => void})`: title `You missed order #${number}` using the order-number helper the Home card already uses; body `There was no answer in ${durationWords(expiresAt - requestedAt)}. The order was cancelled and the customer was refunded.` (when `requestedAt` is unknown: `There was no answer in time. The order was cancelled and the customer was refunded.`); actions `See it in Orders` and `Dismiss`.
- Home shows the notice for the newest order in the operational list that is timed out, was updated in the last 24 hours, and is not dismissed. `See it in Orders` → `navigation.navigate('ChefOrderDetail', {orderId})`. If the operational list never contains closed orders (check `chefOperationalApi.listOrders` and its tests), also look in the first page of past orders the Home model already loads, if any; if neither source has closed orders, say so in the report and wire the notice to the source that exists.

- [ ] **Step 1: Write the failing tests**: `aTimedOutOrderIsLabelledMissed`, `aDeclinedOrderStaysRejected`, `noticeNamesTheRealDuration` ("5 minutes 30 seconds"), `noticeWithoutAStartTimeSaysInTime`, `dismissedOrdersAreRemembered`, `storageFailureDoesNotThrow`.
- [ ] **Step 2: Run** `npx jest src/features/chefOrders/domain/chefOrderFilters.test.ts src/features/chefDashboard` — Expected: new tests fail.
- [ ] **Step 3: Implement.** Match the canvas board "New 6".
- [ ] **Step 4: Run** `npx jest src/features/chefDashboard src/features/chefOrders src/features/chefPayout` and `npx tsc --noEmit` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): missed-order notice and label for the chef`

---

### Task 9: Version 1.36.21 and whole-app check

**Files:**
- Modify: `android/app/build.gradle` (lines 103-104), `features/chefProfile/screens/ChefProfileScreen.tsx` (line 29), `features/customerSettings/domain/customerSettingsChildModel.ts` (line 2), `KUSHIRAVI_VERSION.md` (new section at the top of the version list, in the file's own style)
- Test: `features/chefProfile/screens/ChefProfileScreen.test.tsx` if it asserts the version

- [ ] **Step 1:** Set versionCode `121`, versionName `"1.36.21"`, both app version constants `'1.36.21'`. Add the `KUSHIRAVI_VERSION.md` section: `### Version 1.36.21 - chef accept countdown, 1 Dec 2026`, with 5 lines: what the customer sees, what the chef sees, that it needs order-service with PR #722 deployed and the new timing switched on, that on older servers nothing changes, and the commit range.
- [ ] **Step 2: Run the whole app suite:** `npx jest` from `apps/mobile` — Expected: all suites pass. Then `npx tsc --noEmit` — Expected: no errors. Then `npx eslint src/shared/chefAcceptance src/shared/haptics src/features/customerOrders src/features/chefDashboard src/features/chefOrders src/features/chefShell` — Expected: no new errors (one old error in an unrelated file is known; list any error you see with its file).
- [ ] **Step 3: Commit** — `App 1.36.21: chef accept countdown for customer and chef`

---

## Not in this plan

- Building or installing an APK (done after the meal plan screens, as one build).
- The floating order bubble on the customer Home.
- Push notifications.
