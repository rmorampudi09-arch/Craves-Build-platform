# Custom meal plans, releases 3 and 4 (app 1.36.22) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer can build their own Monday to Saturday plan (a chef and a dish per meal), send it as a request, follow it, answer chefs' suggestions and swaps, and replace a chef; a chef can see plan requests and accept, reject, suggest or answer a swap. The whole feature is invisible unless the server says it is on.

**Architecture:** Two new feature folders, `features/customPlans` (customer) and `features/chefPlanRequests` (chef), each with `api`, `query`, `domain`, `screens`, following `features/customerSubscription` and `features/chefSubscription`. New screens are registered in the existing meal plan stack and the chef product stack. Existing screens gain one card each. No existing flow changes.

**Tech Stack:** React Native 0.85, TypeScript, react-query, zod, jest + react-test-renderer. From `C:\madv\apps\mobile`: `npx jest <path>`, `npx tsc --noEmit --pretty false`, `npx eslint <paths>`.

**Spec:** `docs/superpowers/specs/2026-11-30-custom-meal-plans-design.md` (sections 4 and 6.6) and the 16 screens at https://claude.ai/artifact/ARkUbRBuXPtDHsmvzPur61 (source `design-review/custom-meal-plans/*.dc.html` in the Downloads working folder; board names are quoted in the tasks).

**Workspace:** `C:\madv`, branch `feat/timer-and-custom-plans-app`, after the accept-timer plan (app 1.36.21). Paths are relative to `apps/mobile/src` unless they start with `android/` or `docs/`.

## Server contract (subscription-service, PR #721)

All routes need the signed-in user. When the feature is off or the server is older, every route except `config` answers 404.

Customer, base `/api/v1/subscriptions/plan-requests`:

| Call | Body / query | Returns |
|---|---|---|
| `GET /config` | | `{enabled, chefAnswerHours, customerAnswerHours, payHours}` |
| `GET /eligible-chefs` | `addressId`, `isoDayOfWeek` (1-6), `mealSlotCode` | `EligibleChef[]` |
| `POST /` (header `Idempotency-Key`) | `{deliveryAddressId, billingPeriod, meals: [{isoDayOfWeek, mealSlotCode, chefIdentityId, menuItemId, quantity}]}` | `PlanRequest` (201) |
| `GET /mine` | | `PlanRequest[]` (10 newest) |
| `GET /{requestId}` | | `PlanRequest` |
| `POST /{requestId}/cancel` | | `PlanRequest` |
| `POST /{requestId}/meals/{mealId}/suggestion/answer` | `{answer: "ACCEPT" \| "DECLINE"}` | `PlanRequest` |
| `POST /{requestId}/meals/{mealId}/replace` | `{chefIdentityId, menuItemId, quantity}` | `PlanRequest` |

Chef, base `/api/v1/chef/plan-requests`:

| Call | Body | Returns |
|---|---|---|
| `GET /` | | `ChefPlanRequest[]` (50 newest) |
| `GET /{requestId}` | | `ChefPlanRequest` |
| `POST /{requestId}/meals/{mealId}/accept` | | `ChefPlanRequest` |
| `POST /{requestId}/meals/{mealId}/reject` | | `ChefPlanRequest` |
| `GET /{requestId}/meals/{mealId}/week` | | `WeekSlot[]` (18) |
| `POST /{requestId}/meals/{mealId}/suggest` | `{menuItemId?, isoDayOfWeek?, mealSlotCode?, note?}` | `ChefPlanRequest` |
| `POST /{requestId}/swaps/{suggestionId}/answer` | `{answer: "YES" \| "NO"}` | `ChefPlanRequest` |

Shapes (money as number or string, times ISO-8601):

```ts
EligibleChef    {chefIdentityId, kitchenId, kitchenName, distanceMeters, full: boolean, blockedMenuItemIds: string[]}
PlanRequest     {id, status, closeReason|null, billingPeriod, weeks, deliveryAddressId, payBy|null, weeklyPrice, totalPrice, currency, createdAt, meals: Meal[]}
Meal            {id, isoDayOfWeek, mealSlotCode, chefIdentityId, kitchenId, kitchenName, menuItemId, itemName, quantity, unitPrice, status, answerBy|null, replacementUsed, suggestion: Suggestion|null}
Suggestion      {id, kind, menuItemId|null, itemName|null, unitPrice|null, isoDayOfWeek|null, mealSlotCode|null, swapWithMealId|null, note|null, status}
ChefPlanRequest {requestId, bucket, status, customerFirstName, customerArea|null, billingPeriod, weeks, weeklyAmount, totalAmount, answerBy|null, meals: Meal[], swapQuestions: SwapQuestion[]}
SwapQuestion    {suggestionId, mealId, fromIsoDayOfWeek, fromMealSlotCode, toIsoDayOfWeek, toMealSlotCode, answerBy|null}
WeekSlot        {isoDayOfWeek, mealSlotCode, state}
```

Values: `status` (request) `WAITING | READY_TO_PAY | STARTED | REJECTED | CANCELLED | EXPIRED`; `closeReason` `CHEF_REJECTED | CUSTOMER_CANCELLED | CUSTOMER_TIMEOUT | PAYMENT_TIMEOUT`; meal `status` `WAITING_CHEF | ACCEPTED | SUGGESTED | SWAP_ASKED | REJECTED`; suggestion `kind` `DISH | SLOT | DISH_AND_SLOT | SWAP`, `status` `WAITING_CUSTOMER | WAITING_OTHER_CHEF`; `billingPeriod` `WEEKLY | FORTNIGHTLY | MONTHLY`; `mealSlotCode` `BREAKFAST | LUNCH | DINNER`; `bucket` `TO_ANSWER | WAITING_OTHERS | CLOSED`; week `state` `FREE | YOURS | CURRENT | SWAPPABLE | TAKEN`. In a chef's view `suggestion.swapWithMealId` is always null.

Errors are `AppApiError` with a server `code` and a plain `message` fit to show. Payment for a request does not exist on the server yet.

## Global Constraints

- Hidden by default: nothing of this feature shows unless `GET /config` answered `enabled: true` in this app session. A 404, any error, or `enabled: false` means hidden, silently.
- Existing meal plan screens and flows behave exactly as in 1.36.21 apart from the one card each task adds.
- Parsers are zod and tolerant of extra keys; an unknown enum value in a list drops that row, never the whole list; a single-object response that does not parse throws `AppApiError('CUSTOM_PLAN_INVALID_RESPONSE', 'Your plan request could not be read. Please refresh and try again.')`.
- Days are Monday to Saturday (ISO 1 to 6); slots are `BREAKFAST`, `LUNCH`, `DINNER` only (the app's `SNACK` slot is not offered here).
- One meal per day and slot; quantity 1 to 20; at most 18 meals.
- Money is formatted with `formatPlanPrice` from `features/customerSubscription/domain/mealPlanPresentation`.
- Every server error is shown with `toAppApiError(error).message`; nothing is retried automatically.
- Mutations invalidate the custom plan queries in `onSettled`, also after a failure.
- A chef screen never shows another chef's kitchen or dish; the week grid shows other chefs' slots only as `Taken` or `Swap`.
- Payment is not available: `export const CUSTOM_PLAN_PAYMENT_AVAILABLE = false;` in `features/customPlans/api/customPlanApi.ts`. While false, the pay screen explains it and has no pay button.
- Exact copy is fixed by this plan; do not reword. Accessibility: role, label and state on every pressable, `allowFontScaling={textDefaults.allowFontScaling}` on every `Text`, touch targets at least 48.
- Follow `apps/mobile/AGENTS.md`. No Gradle, no APK in this plan. Commit after every task, no push.
- Version (Task 12): versionCode `122`, versionName `"1.36.22"`.

## Review Focus

1. Server without the feature (404 on config). Expected: no new card, no new row, no error shown anywhere. Pinned in Task 1 (`config404MeansOff`), Task 3 (`exploreHasNoCardWhenTheFeatureIsOff`), Task 9 (`noRequestsRowWhenTheFeatureIsOff`).
2. Double tap on Send, or a retry after a lost response. Expected: one request (same `Idempotency-Key` for the same draft). Pinned in Task 5 (`aRetryReusesTheSameKey`).
3. The request changed on the server while a screen was open (a chef answered, a deadline passed): the action answers 409. Expected: the message is shown and the screen reloads the request. Pinned in Task 7 (`aConflictShowsTheMessageAndRefreshes`) and Task 10 (`aConflictRefreshesTheRequest`).
4. Long names and large text (kitchen names, dish names, font scale 1.3). Expected: text wraps, buttons stay reachable. Pinned in Task 3 (`longNamesWrapInTheDayCard`) by rendering with a 60-character dish name and asserting no `numberOfLines={1}` on it.
5. A list row the app cannot read (new status from a newer server). Expected: that request is skipped, the others show. Pinned in Task 1 (`anUnreadableRequestIsSkippedInLists`).

---

### Task 1: Customer API, queries and the feature gate

**Files:**
- Create: `features/customPlans/api/customPlanApi.ts`, `features/customPlans/query/customPlanQueries.ts`
- Test: `features/customPlans/api/customPlanApi.test.ts`, `features/customPlans/query/customPlanQueries.test.tsx`

**Interfaces (produces):**
- Types exactly as in "Server contract", exported with these names: `CustomPlanConfig`, `EligibleChef`, `PlanRequest`, `PlanRequestMeal`, `PlanRequestSuggestion`, and unions `PlanRequestStatus`, `PlanRequestCloseReason`, `PlanMealStatus`, `PlanSuggestionKind`, `PlanSuggestionStatus`, `PlanLength` (`'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY'`), `PlanSlot` (`'BREAKFAST' | 'LUNCH' | 'DINNER'`). Money fields are `string` (use the `moneyValue` pattern of `customerSubscriptionApi.ts`). Also export the zod schemas `planRequestMealSchema` and `planRequestSuggestionSchema` (Task 8 reuses them).
- `export const CUSTOM_PLAN_PAYMENT_AVAILABLE = false;`
- `customPlanApi`: `getConfig(signal?)`, `listEligibleChefs({addressId, isoDayOfWeek, mealSlotCode}, signal?)`, `create(input: {deliveryAddressId: string; billingPeriod: PlanLength; meals: {isoDayOfWeek: number; mealSlotCode: PlanSlot; chefIdentityId: string; menuItemId: string; quantity: number}[]}, idempotencyKey: string)`, `listMine(signal?)`, `get(requestId, signal?)`, `cancel(requestId)`, `answerSuggestion(requestId, mealId, answer: 'ACCEPT' | 'DECLINE')`, `replaceChef(requestId, mealId, {chefIdentityId, menuItemId, quantity})`. `getConfig` returns `{enabled: false, ...24s}` on a 404 instead of throwing.
- Queries: key prefix `['craves','v1','private','customer-custom-plans']` built like `createMealPlanQueryKey`; `useCustomPlansConfig(): {enabled: boolean; config: CustomPlanConfig | null}` (stale time 5 minutes; `enabled` false while loading, on error, on 404); `useMyPlanRequestsQuery()` (only fetches when enabled; stale 30 s); `usePlanRequestQuery(requestId)`; `useEligibleChefsQuery({addressId, isoDayOfWeek, mealSlotCode} | null)`; `usePlanRequestActions(requestId)` returning `{cancel, answerSuggestion, replaceChef, pending}` in the style of `useSubscriptionActions`; `invalidateCustomPlanQueries(queryClient)`.

- [ ] **Step 1: Write the failing tests**: `config404MeansOff`, `configErrorMeansOff`, `parsesARequestWithASwapSuggestion`, `anUnreadableRequestIsSkippedInLists` (one row with status `"NEW_THING"` among three), `aSingleUnreadableRequestThrowsTheContractError`, `createSendsTheIdempotencyKeyHeader`, `createRefusesAnEmptyKey`, `eligibleChefsSendsTheThreeQueryParameters`, `mineIsNotFetchedWhileTheFeatureIsOff`, `actionsInvalidateAfterAFailure`.
- [ ] **Step 2: Run** `npx jest src/features/customPlans` — Expected: fails (modules missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): custom plan request API, queries and feature gate`

---

### Task 2: Words, dates and sums

**Files:**
- Create: `features/customPlans/domain/customPlanPresentation.ts`
- Test: `features/customPlans/domain/customPlanPresentation.test.ts`

**Interfaces (produces, all pure):**

```ts
export const PLAN_DAYS = [1, 2, 3, 4, 5, 6] as const;
export const PLAN_SLOTS: readonly PlanSlot[] = ['BREAKFAST', 'LUNCH', 'DINNER'];
export const PLAN_LENGTHS: readonly {value: PlanLength; label: string; weeks: 1 | 2 | 4}[];   // '1 week', '2 weeks', '1 month'
export function dayName(isoDayOfWeek: number, style: 'long' | 'short'): string;                 // 'Wednesday' / 'Wed'
export function slotName(slot: string): string;                                                 // 'Lunch'
export function mealSlotTitle(isoDayOfWeek: number, slot: string, style: 'long' | 'short'): string; // 'Wednesday lunch' / 'Wed lunch'
export function lengthLabel(length: string): string;                                            // '2 weeks'
export function weeksOf(length: string): 1 | 2 | 4;
export interface DraftMeal {isoDayOfWeek: number; mealSlotCode: PlanSlot; chefIdentityId: string; kitchenId: string; kitchenName: string; menuItemId: string; itemName: string; unitPrice: number; quantity: number; imageUrl: string | null}
export function draftWeeklyPrice(meals: readonly DraftMeal[]): number;
export function draftTotalPrice(meals: readonly DraftMeal[], length: PlanLength): number;
export function draftSummary(meals: readonly DraftMeal[]): string;                              // '6 meals · 4 chefs' (singular: '1 meal · 1 chef')
export function formatDeadline(iso: string): string;                                            // 'Wed, 2 Dec, 11:10 am' (hand-formatted, no Intl)
export function timeLeft(iso: string, nowMs: number): string;                                   // '14 h left', '40 min left', 'Time is up'
export function mealStatusBadge(meal: PlanRequestMeal, nowMs: number): {label: string; tone: 'neutral' | 'success' | 'warning' | 'error'};
export function requestStatusBadge(request: Pick<PlanRequest, 'status' | 'closeReason'>): {label: string; tone: 'neutral' | 'success' | 'warning' | 'error'};
export function requestClosedText(closeReason: string | null): string;
export function needsCustomerAnswer(meal: PlanRequestMeal): boolean;                            // SUGGESTED with a WAITING_CUSTOMER suggestion, or REJECTED
export function progressOf(request: PlanRequest): {accepted: number; total: number; needYou: number; earliestAnswerBy: string | null};
export function swapPreview(request: PlanRequest, meal: PlanRequestMeal): {now: [PlanRequestMeal, PlanRequestMeal]; after: [{slot: string; meal: PlanRequestMeal}, {slot: string; meal: PlanRequestMeal}]} | null;
export function distanceLabel(meters: number): string;                                          // '850 m', '1.2 km'
```

Fixed words:
- `mealStatusBadge`: `ACCEPTED` → `Accepted` success; `WAITING_CHEF` → `` `Waiting · ${timeLeft}` `` neutral (just `Waiting` without a deadline); `SUGGESTED` → `Needs your answer` warning; `SWAP_ASKED` → `Asking the other chef` neutral; `REJECTED` → `Said no` error.
- `requestStatusBadge`: `WAITING` → `Waiting for chefs` warning; `READY_TO_PAY` → `Ready to start` success; `STARTED` → `Started` success; `REJECTED` → `Not accepted` error; `CANCELLED` → `Cancelled` neutral; `EXPIRED` → `Ended` neutral.
- `requestClosedText`: `CHEF_REJECTED` → `A chef could not take a meal, so this request ended.`; `CUSTOMER_CANCELLED` → `You cancelled this request.`; `CUSTOMER_TIMEOUT` → `This request ended because an answer was not given in time.`; `PAYMENT_TIMEOUT` → `This request ended because it was not paid in time.`; otherwise `This request has ended.`

- [ ] **Step 1: Write the failing tests**, one `it` per function with the example values above, plus: `draftPricesMultiplyQuantityAndWeeks` (140×1 + 160×2, `FORTNIGHTLY` → 460 and 920), `deadlineFormatsMorningNoonAndMidnight`, `timeLeftRoundsDownHoursAndShowsMinutesUnderAnHour`, `progressCountsAcceptedAndNeedsYou`, `swapPreviewExchangesTheTwoSlots`, `swapPreviewIsNullWhenTheOtherMealIsGone`.
- [ ] **Step 2: Run** `npx jest src/features/customPlans/domain` — Expected: fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: all pass.
- [ ] **Step 5: Commit** — `feat(app): custom plan words, dates and sums`

---

### Task 3: Draft state, builder screen and the Explore card

**Files:**
- Create: `features/customPlans/state/CustomPlanDraftContext.tsx`, `features/customPlans/screens/CustomPlanBuilderScreen.tsx`, `features/customPlans/components/MakeYourOwnPlanCard.tsx`
- Modify: `app/navigation/types.ts` (`CustomerMealPlanStackParamList`, about lines 139-150), `features/customerSubscription/navigation/CustomerMealPlanNavigator.tsx` (provider + screens), `features/customerSubscription/screens/MealPlansScreen.tsx` (Explore list header, about lines 432-480)
- Test: `features/customPlans/state/CustomPlanDraftContext.test.tsx`, `features/customPlans/screens/CustomPlanBuilderScreen.test.tsx`, `features/customerSubscription/screens/MealPlanScreens.test.tsx` (extend)

**Interfaces:**
- Add to `CustomerMealPlanStackParamList` (all seven routes now, later tasks register their screens):

```ts
  CustomPlanBuilder: undefined;
  CustomPlanPickChef: {isoDayOfWeek: number; replace?: {requestId: string; mealId: string; mealSlotCode: 'BREAKFAST' | 'LUNCH' | 'DINNER'}};
  CustomPlanPickDish: {isoDayOfWeek: number; mealSlotCode: 'BREAKFAST' | 'LUNCH' | 'DINNER'; chefIdentityId: string; kitchenId: string; kitchenName: string; blockedMenuItemIds: string[]; replace?: {requestId: string; mealId: string}};
  CustomPlanReview: undefined;
  CustomPlanRequest: {requestId: string};
  CustomPlanMealAnswer: {requestId: string; mealId: string};
  CustomPlanPay: {requestId: string};
```

- `CustomPlanDraftProvider` (mounted in the navigator beside `MealPlanCheckoutProvider`) and `useCustomPlanDraft(): {length: PlanLength; setLength(l): void; meals: readonly DraftMeal[]; putMeal(meal: DraftMeal): void; removeMeal(isoDayOfWeek, mealSlotCode): void; clear(): void; sendAttempt: React.RefObject<{fingerprint: string; key: string} | null>}`. `putMeal` replaces a meal on the same day and slot. Default length `WEEKLY`.
- `MakeYourOwnPlanCard({onStart}: {onStart: () => void})`.

Builder screen (canvas board "2. Build the week"): header title `Your own plan`; label `How long` with a three-way choice `1 week` / `2 weeks` / `1 month`; helper `The same menu repeats every week. Sunday is off.`; one card per day Monday to Saturday with the day name and an `Add meal` action (opens `CustomPlanPickChef` with that day); each meal row shows the dish photo, the slot name in small capitals, the dish name, the kitchen name, `× n` when quantity is above 1, the price (`unitPrice × quantity`), and a `Remove` icon button (label `` `Remove ${mealSlotTitle}` ``); a day with all three slots filled disables `Add meal`. Bottom bar (`BottomPriceBar`): price `formatPlanPrice(draftWeeklyPrice)`, unit `per week`, footnote `draftSummary(meals)`, button `Continue` (disabled with no meals) → `CustomPlanReview`.

Explore card (board "1. Meal plans: new Make your own plan card"), rendered as the first item of the Explore list header only when `useCustomPlansConfig().enabled`: a small `New` badge, title `Make your own plan`, text `Pick a chef and a dish for each day, Monday to Saturday. Chefs accept, then you pay.`, button `Start` → `navigation.navigate('CustomPlanBuilder')`.

- [ ] **Step 1: Write the failing tests**: `puttingAMealOnATakenSlotReplacesIt`, `removingAMealUpdatesThePrice`, `builderShowsSixDaysAndNoSunday`, `continueIsDisabledWithoutMeals`, `addMealOpensTheChefPickerForThatDay`, `aFullDayDisablesAddMeal`, `longNamesWrapInTheDayCard`, `exploreShowsTheCardWhenTheFeatureIsOn`, `exploreHasNoCardWhenTheFeatureIsOff`.
- [ ] **Step 2: Run** `npx jest src/features/customPlans src/features/customerSubscription/screens/MealPlanScreens.test.tsx` — Expected: new tests fail.
- [ ] **Step 3: Implement.** Register `CustomPlanBuilder` in the navigator.
- [ ] **Step 4: Run** `npx jest src/features/customPlans src/features/customerSubscription` and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): build your own meal plan (week builder and entry card)`

---

### Task 4: Choose a chef, choose a dish

**Files:**
- Create: `features/customPlans/screens/CustomPlanPickChefScreen.tsx`, `features/customPlans/screens/CustomPlanPickDishScreen.tsx`
- Modify: `features/customerSubscription/navigation/CustomerMealPlanNavigator.tsx` (register both)
- Test: `features/customPlans/screens/CustomPlanPickScreens.test.tsx`

**Interfaces:**
- Consumes: `useEligibleChefsQuery`, `useSelectedDeliveryAddress` (`features/customerSubscription/state/MealPlanCheckoutContext`), `useCustomerKitchenProfileQuery(kitchenId)` (`features/kitchenProfile/query/kitchenProfileQueries`) for `profile.menuItems`, `useCustomPlanDraft`, `usePlanRequestActions`.

Chef picker (board "3. Choose a chef for one meal"): title = the long day name; label `Which meal` with `Breakfast` / `Lunch` / `Dinner` (slots already used on that day in the draft are disabled; in replace mode the slot is fixed and the choice is hidden); section label `Choose a chef`, helper `` `Chefs near ${address label} who cook ${slot lower-case} on ${day}s.` ``; rows: kitchen name, `` `${distanceLabel}` ``; a `full` chef is dimmed, not pressable, with ``Full on ${day} ${slot}``; tap → `CustomPlanPickDish` with the chef's ids and `blockedMenuItemIds`. Empty list: `No chef near you cooks this meal on this day yet.` No delivery address: `Choose a delivery address first.` with a button `Choose address` → `MealPlanAddress`. Info line: `You can pick a different chef for every day. Each chef must accept their own meals.`

Dish picker (board "4. Choose a dish from that kitchen"): title = kitchen name; a tag with `mealSlotTitle(..., 'long')` and `Pick one dish`; the kitchen's dishes without the blocked ids: veg mark, name, description (two lines at most), price, `Add` button; the chosen dish shows a quantity stepper 1 to 20 instead of `Add`; footer button `` `Add to ${mealSlotTitle long} · ${price × quantity}` ``. Build mode: `putMeal(...)` then go back to the builder (`navigation.pop(2)`). Replace mode: footer `` `Ask ${kitchenName} for this meal` `` → `replaceChef(requestId, mealId, {...})`, then `navigation.navigate('CustomPlanRequest', {requestId})`; on error show the message and stay. Note under the list: `Dishes on sale at this kitchen.`

- [ ] **Step 1: Write the failing tests**: `slotsAlreadyUsedThatDayAreDisabled`, `aFullChefCannotBeChosen`, `choosingAChefOpensItsDishesWithoutBlockedOnes`, `noAddressAsksToChooseOne`, `addingADishPutsItInTheDraftAndReturns`, `quantityStaysBetweenOneAndTwenty`, `replaceModeAsksTheNewChefAndOpensTheRequest`, `replaceFailureShowsTheServerMessage`.
- [ ] **Step 2: Run** `npx jest src/features/customPlans/screens/CustomPlanPickScreens.test.tsx` — Expected: fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/features/customPlans` and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): choose a chef and a dish for a custom plan meal`

---

### Task 5: Check and send

**Files:**
- Create: `features/customPlans/screens/CustomPlanReviewScreen.tsx`
- Modify: navigator (register)
- Test: `features/customPlans/screens/CustomPlanReviewScreen.test.tsx`

Screen (board "5. Check and send (no payment yet)"): title `Check your request`; a card with rows `Length` → `` `${lengthLabel} · ${n} meals a week` ``, `First meal` → `You pick the date when you pay`, `Deliver to` → address label and area with a `Change` action → `MealPlanAddress`; section `Your week`: one row per meal in day and slot order: `` `${mealSlotTitle short} · ${itemName}` `` (with `× n` when above 1), kitchen name, price; a bill card: `Meals per week`, the length label with the total, `Delivery` → `Included`, and a total row `You pay later`; info text: `` `You do not pay now. ${chefCount} ${chef/chefs} get ${chefAnswerHours} hours to answer. You pay only after every chef accepts. If one chef says no, you can pick another chef once.` `` (hours from `useCustomPlansConfig`); footer button `` `Send request to ${chefCount} ${chef/chefs}` ``.

Send: the idempotency key is created once per draft fingerprint (JSON of length, address id and the sorted meals) and kept in `sendAttempt`; a second press or a retry with the same draft reuses it; a changed draft gets a new key (same idea as `checkoutAttempt` in `MealPlanCheckoutContext`). On success: `clear()` the draft, invalidate, and `navigation.reset` to `[MealPlans, CustomPlanRequest {requestId}]`. On failure: show `toAppApiError(e).message` in a `RecoverableErrorBanner`, keep the draft. While sending the button shows loading and cannot be pressed again.

- [ ] **Step 1: Write the failing tests**: `listsMealsInDayAndSlotOrder`, `sendsTheDraftWithTheChosenAddress`, `aRetryReusesTheSameKey`, `aChangedDraftGetsANewKey`, `successClearsTheDraftAndOpensTheRequest`, `failureKeepsTheDraftAndShowsTheMessage`, `noAddressDisablesSend`.
- [ ] **Step 2: Run** `npx jest src/features/customPlans/screens/CustomPlanReviewScreen.test.tsx` — Expected: fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/features/customPlans` and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): check and send a custom plan request`

---

### Task 6: The request on My plans, and its status screen

**Files:**
- Create: `features/customPlans/components/PlanRequestCard.tsx`, `features/customPlans/screens/CustomPlanRequestScreen.tsx`
- Modify: `features/customerSubscription/screens/MealPlansScreen.tsx` (My plans tab, about lines 482-528; the default-tab rule about lines 360-365), navigator (register)
- Test: `features/customPlans/screens/CustomPlanRequestScreen.test.tsx`, `features/customerSubscription/screens/MealPlanScreens.test.tsx` (extend)

My plans (board "6. My plans: request is waiting"): when the feature is on, open requests (`WAITING`, `READY_TO_PAY`) show above the plan cards as `PlanRequestCard`: title `Your own plan`, the `requestStatusBadge`, line `` `${lengthLabel} · ${n} meals a week · ${chefCount} ${chef/chefs}` ``, a progress bar with `` `${accepted} of ${total} meals accepted` ``; when `needYou > 0` a highlighted row `` `${needYou} ${chef needs/chefs need} your answer` `` with `` `Answer by ${formatDeadline(earliest)}` ``; when `READY_TO_PAY` a row `All chefs accepted` with `` `Pay by ${formatDeadline(payBy)}` ``; action `View request` → `CustomPlanRequest`. An open request also makes My plans the default tab and suppresses the "No meal plans yet" empty state.

Status screen (board "7. Request status, meal by meal"): title `Your request`; a box with the badge label and `` `Sent ${formatDeadline(createdAt)}. You pay after all chefs accept.` ``; section `Needs your answer` (only when any): one row per meal for which `needsCustomerAnswer` is true: slot title, a line by case (`` `${kitchenName} suggests another dish` `` for `DISH`, `` `${kitchenName} suggests another day or time` `` for `SLOT` and `DISH_AND_SLOT`, `` `${kitchenName} asks to swap days` `` for `SWAP`, `` `${kitchenName} cannot take this meal` `` for `REJECTED`), `` `Answer by ${formatDeadline(answerBy)}` ``, action `See` → `CustomPlanMealAnswer`; section `Other meals` (`All meals` when the first section is absent): dish photo, slot title, dish name, kitchen name, `mealStatusBadge`. `READY_TO_PAY`: a primary button `Pick a date and pay` → `CustomPlanPay`. Open request: a ghost button `Cancel request` with a confirm (`Cancel this request?` / `All chefs will be told. You can build a new plan any time.` / `Cancel request` / `Keep it`). Closed request: `requestClosedText(closeReason)` and a button `Build a new plan` → `CustomPlanBuilder`. Pull to refresh; refetch when the screen gains focus.

- [ ] **Step 1: Write the failing tests**: `anOpenRequestShowsOnMyPlansWithItsProgress`, `noRequestCardWhenTheFeatureIsOff`, `needsYourAnswerListsSuggestionsSwapsAndRejections`, `seeOpensTheMealAnswerScreen`, `cancelAsksFirstThenCancels`, `readyToPayOffersPickADateAndPay`, `aClosedRequestExplainsWhyAndOffersANewPlan`, `loadErrorShowsRetry`.
- [ ] **Step 2: Run** `npx jest src/features/customPlans src/features/customerSubscription/screens/MealPlanScreens.test.tsx` — Expected: new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/features/customPlans src/features/customerSubscription` and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): custom plan request card and status screen`

---

### Task 7: Answer a chef, and the pay screen

**Files:**
- Create: `features/customPlans/screens/CustomPlanMealAnswerScreen.tsx`, `features/customPlans/screens/CustomPlanPayScreen.tsx`
- Modify: navigator (register both); `features/notifications/domain/customerNotificationsModel.ts` and `features/notifications/screens/CustomerNotificationsScreen.tsx` (new destination)
- Test: `features/customPlans/screens/CustomPlanMealAnswerScreen.test.tsx`, `features/customPlans/screens/CustomPlanPayScreen.test.tsx`, `features/notifications/domain/customerNotificationsModel.test.ts` (extend)

Meal answer screen, one of three bodies chosen from the meal (boards 8, 9, 10). All show `` `Answer by ${formatDeadline(answerBy)}` `` as a warning tag.
- Dish or slot suggestion (`SUGGESTED`, kind `DISH`, `SLOT`, `DISH_AND_SLOT`): title = long slot title; `` `${kitchenName} suggests a change` `` and the chef's note in quotes when present; two cards side by side, `You asked` (dish, slot title when the slot changes, price) and `Chef offers` (suggested dish or the same dish, new slot title when it changes, price); when the price changes, two rows `Plan price now` and `` `With ${offered dish}` `` per week (current weekly price, and current ± the difference × quantity). Buttons: primary `` `Accept ${offered dish}` `` (for a slot-only change: `` `Accept ${new slot title}` ``) → `answerSuggestion(..., 'ACCEPT')`; outline `` `Choose another chef for ${long day}` `` (hidden when `replacementUsed`) → `CustomPlanPickChef` in replace mode; ghost `Cancel whole request` (same confirm as Task 6).
- Swap (`SUGGESTED`, kind `SWAP`): title `Swap days?`; `` `${kitchenName} cannot cook on ${long day}` `` and `` `They ask to cook on ${target slot title} instead.` ``; two cards from `swapPreview`: `Your plan now` and `After swap`, each listing the two slots with dish and kitchen; info `` `Same dishes, same price. If you agree, we ask ${other kitchen} to move. If they say no, your plan stays as it is and ${kitchenName} must accept ${long day} or say no.` ``. Buttons: primary `` `Agree and ask ${other kitchen}` `` → `ACCEPT`; outline `Keep my plan as it is` → `DECLINE`.
- Rejected (`REJECTED`): title = long slot title; an error box `` `${kitchenName} cannot take this meal.` ``; the meal row with a `Said no` badge; heading `Pick another chef for this meal`; texts `` `You can replace the chef once. Your ${n} other ${meal/meals} stay as they are while you choose.` `` and `` `If you do not choose by ${formatDeadline(answerBy)}, the whole request is cancelled and all chefs are told.` ``. Buttons: primary `Choose another chef` → `CustomPlanPickChef` in replace mode; ghost `Cancel whole request`.
- Any other meal state (someone answered meanwhile): text `This meal no longer needs your answer.` and a button `Back to your request`.
- After a successful action go back to `CustomPlanRequest`. On error show the message; when the error status is 409 also refetch the request.

Pay screen (board "11. All chefs accepted: pick the date and pay"): title `Ready to start`; a success box `` `All ${chefCount} chefs accepted your plan` ``; the meals as in Task 5; the bill (`Meals per week`, length with total, `Delivery` → `Included`, `To pay`); a warning tag `` `Pay by ${formatDeadline(payBy)} or the request ends` ``. While `CUSTOM_PLAN_PAYMENT_AVAILABLE` is false: an info box `Payment for your own plan is not open yet. Your chefs have accepted; nothing more is needed from you now.` and no pay button. (When it becomes true, a later change adds the date row and the button.) If the request is not `READY_TO_PAY`: `This request is not ready to pay.` and `Back to your request`.

Notifications: a notice with `targetType` `PLAN_REQUEST` and a valid `targetId` resolves to `{route: 'CustomPlanRequest', requestId}`; tapping it opens Home → `CustomerSettingsSubscription` → `CustomPlanRequest` (same way the screen reaches other nested routes). Category `UPDATES`.

- [ ] **Step 1: Write the failing tests**: `aDishSuggestionShowsAskedAndOfferedWithThePriceChange`, `acceptingADishSuggestionCallsAccept`, `chooseAnotherChefIsHiddenAfterTheOneReplacement`, `aSwapShowsNowAndAfter`, `keepMyPlanDeclinesTheSwap`, `aRejectedMealOffersAnotherChefWithTheDeadline`, `aMealThatNoLongerNeedsAnAnswerSaysSo`, `aConflictShowsTheMessageAndRefreshes`, `payScreenExplainsPaymentIsNotOpen`, `payScreenForANonReadyRequestSendsBack`, `aPlanRequestNoticeOpensTheRequest`.
- [ ] **Step 2: Run** `npx jest src/features/customPlans src/features/notifications` — Expected: new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/features/customPlans src/features/notifications src/features/customerSubscription` and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): answer chef suggestions and swaps; pay summary for a custom plan`

---

### Task 8: Chef API, queries and words

**Files:**
- Create: `features/chefPlanRequests/api/chefPlanRequestApi.ts`, `features/chefPlanRequests/query/chefPlanRequestQueries.ts`, `features/chefPlanRequests/domain/chefPlanRequestPresentation.ts`
- Test: one test file beside each

**Interfaces (produces):**
- Types `ChefPlanRequest`, `ChefSwapQuestion`, `WeekSlot`, unions `ChefRequestBucket`, `WeekSlotState`; meals reuse `planRequestMealSchema` from Task 1.
- `chefPlanRequestApi`: `list(signal?)`, `get(requestId, signal?)`, `accept(requestId, mealId)`, `reject(requestId, mealId)`, `week(requestId, mealId, signal?)`, `suggest(requestId, mealId, {menuItemId?, isoDayOfWeek?, mealSlotCode?, note?})`, `answerSwap(requestId, suggestionId, 'YES' | 'NO')`. Errors as `AppApiError` (code `CHEF_PLAN_REQUEST_INVALID_RESPONSE` for an unreadable single response; unreadable rows are skipped in the list). The gate is the shared `useCustomPlansConfig()` from Task 1.
- Queries (prefix `['craves','v1','private','chef-plan-requests']`, role `CHEF`): `useChefPlanRequestsQuery()` (only when the feature is on; stale 30 s; refetch every 60 s while the screen is focused), `useChefPlanRequestQuery(requestId)`, `useChefPlanWeekQuery(requestId, mealId, enabled)`, `useChefPlanRequestActions(requestId)` → `{accept, reject, suggest, answerSwap, pending}`, invalidating in `onSettled`.
- Presentation: `toAnswerCount(requests): number`; `groupRequests(requests): {toAnswer; waiting; closed}`; `chefRequestSubtitle(request): string` (`` `${meals.length} ${meal/meals} a week from you: ${'Mon lunch, Wed lunch'}` ``); `chefMealBadge(meal, nowMs)` (`ACCEPTED` → `You accepted` success; `SUGGESTED` or `SWAP_ASKED` → `You suggested a change` neutral; `REJECTED` → `You said no` error; `WAITING_CHEF` → null); `weekCellLabel(state): string` (`Free`, `Yours`, `Now`, `Swap`, `Taken`); `customerLine(request): string` (`` `${firstName} · ${area}` ``, just the name without an area).

- [ ] **Step 1: Write the failing tests**: `listSkipsAnUnreadableRow`, `suggestSendsOnlyTheFieldsGiven`, `answerSwapPostsYesOrNo`, `listIsNotFetchedWhileTheFeatureIsOff`, `countsRequestsToAnswer`, `groupsByBucket`, `subtitleNamesTheChefsMeals`, `weekCellLabels`.
- [ ] **Step 2: Run** `npx jest src/features/chefPlanRequests` — Expected: fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): chef plan request API, queries and words`

---

### Task 9: Chef entry row and the requests list

**Files:**
- Create: `features/chefPlanRequests/components/PlanRequestsRow.tsx`, `features/chefPlanRequests/screens/ChefPlanRequestsScreen.tsx`
- Modify: `features/chefSubscription/screens/ChefMealPlansScreen.tsx` (inside the `ScrollView`, before `{body}`, about line 330), `app/navigation/types.ts` (`ChefProductStackParamList`), `app/navigation/ChefRootNavigator.tsx` (register), `features/chefShell/screens/ChefNotificationsScreen.tsx` (`open`, about lines 84-99)
- Test: `features/chefPlanRequests/screens/ChefPlanRequestsScreen.test.tsx`, `features/chefSubscription/screens/ChefMealPlansScreen.test.tsx` (extend)

**Interfaces:** add to `ChefProductStackParamList`: `ChefPlanRequests: undefined; ChefPlanRequest: {requestId: string}; ChefPlanSwapQuestion: {requestId: string; suggestionId: string};` (Tasks 10 and 11 register the last two).

Row on the chef Meal plans list (board "12."), shown above every state of the list only when the feature is on: title `Plan requests`, a `New` badge while `toAnswerCount > 0`, subtitle `Customers ask you to cook on their days`, a chip `` `${n} to answer` `` when above 0, chevron; press → `ChefPlanRequests`.

List screen (board "13. Chef: list of requests"): `ChefTopBar` title `Plan requests` with back; sections in this order, each hidden when empty: `Needs your answer`, `Waiting for others`, `Closed`. Card: `customerLine`, on the right `timeLeft(answerBy)` as a warning chip (to-answer only), `lengthLabel(billingPeriod)`, `chefRequestSubtitle`, and `` `${formatPlanPrice(weeklyAmount)} per week` ``. Waiting card: chip `You accepted`, text `Waiting for other chefs and payment. Nothing to cook yet.` Closed card: chip `Ended`, text `This request is closed.` A to-answer request whose only open item is a swap question shows `Swap question` instead of the subtitle and opens `ChefPlanSwapQuestion`; every other card opens `ChefPlanRequest`. Empty: `EmptyState` title `No plan requests yet`, message `When a customer asks you to cook on their days, it shows here.` Pull to refresh.

Chef notification: a notice whose target type is `PLAN_REQUEST` opens `ChefPlanRequest` with `targetId` when the id is valid, instead of the Menu plans segment; other plan notices keep today's behaviour.

- [ ] **Step 1: Write the failing tests**: `rowShowsTheCountToAnswer`, `noRequestsRowWhenTheFeatureIsOff`, `listGroupsRequestsIntoThreeSections`, `aSwapOnlyRequestOpensTheSwapQuestion`, `emptyListExplains`, `aPlanRequestNoticeOpensThatRequest`.
- [ ] **Step 2: Run** `npx jest src/features/chefPlanRequests src/features/chefSubscription/screens/ChefMealPlansScreen.test.tsx` — Expected: new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/features/chefPlanRequests src/features/chefSubscription src/features/chefShell` and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): chef plan requests entry and list`

---

### Task 10: Chef answers a request

**Files:**
- Create: `features/chefPlanRequests/screens/ChefPlanRequestScreen.tsx`, `features/chefPlanRequests/components/SuggestChangeSheet.tsx`
- Modify: `app/navigation/ChefRootNavigator.tsx` (register `ChefPlanRequest`)
- Test: `features/chefPlanRequests/screens/ChefPlanRequestScreen.test.tsx`, `features/chefPlanRequests/components/SuggestChangeSheet.test.tsx`

Request screen (board "14. Chef: one request, answer each meal"): title `Plan request`; a card with rows `Customer` → `customerLine`, `Length` → `lengthLabel` with a second line `Starts within a week after every chef accepts`, `Answer by` → `formatDeadline(answerBy)` with `timeLeft` as a chip (hidden when nothing is open); section `Your meals each week`; one card per meal: dish photo (from `useChefMenuModel` by `menuItemId`, as `ChefMealPlansScreen` does), slot title long, `` `${itemName} × ${quantity}` ``, price; a `WAITING_CHEF` meal has three buttons `Accept` (primary), `Suggest` (neutral; hidden when the meal already carries a suggestion made by this chef, that is, the server refuses a second one: after a `409 SUGGESTION_ALREADY_USED` hide it), `Reject` (neutral, red text); other meals show `chefMealBadge`. `Reject` asks first: `Reject this meal?` / `The customer can pick another chef once. If they do not, their whole plan ends.` / `Reject` / `Keep`. A bill card: `Your meals per week` and the length with the total. Info text: `Other chefs cook this customer's other days. The plan starts only when every chef accepts and the customer pays. If you reject, the customer can pick another chef once, or the whole plan ends. No answer in time counts as reject.` A swap question in `swapQuestions` shows a card `Swap question` with a button `Answer` → `ChefPlanSwapQuestion`. Closed request: text `This request is closed.` and no buttons. Success of any action shows a toast (`Accepted`, `Rejected`, `Suggestion sent`) through `useChefToast`. Errors show the server message; on a 409 the request is refetched.

Suggest sheet (board "15. Chef: suggest another dish, day or time"), a `ChefSheet` titled `Suggest a change` with the subtitle `` `${slot title long} · ${itemName}` ``; a two-way choice `Another dish` / `Another day or time`:
- `Another dish`: the chef's own dishes that are available (from `useChefMenuModel`), without the current one; single choice.
- `Another day or time`: a grid with columns `Breakfast`, `Lunch`, `Dinner` and rows `Mon` to `Sat` from `useChefPlanWeekQuery`; cells show `weekCellLabel`; `FREE` and `SWAPPABLE` cells are pressable, single choice; `YOURS`, `CURRENT`, `TAKEN` are not. When a `SWAPPABLE` cell is chosen show: `` `${target slot title long} is another chef's meal. The customer and that chef must both agree to swap with you.` ``
- Both choices may be filled (a dish and a slot). An optional input `Reason for the customer (optional)`, 200 characters at most, with a counter. Button `Send suggestion`, disabled until a dish or a slot is chosen; under it `You can suggest once for this meal.`

- [ ] **Step 1: Write the failing tests**: `aWaitingMealHasAcceptSuggestReject`, `acceptCallsTheApiAndShowsAToast`, `rejectAsksFirst`, `anAnsweredMealShowsItsBadgeAndNoButtons`, `aConflictRefreshesTheRequest`, `aClosedRequestHasNoButtons`, `sheetSendsADishSuggestion`, `sheetSendsASlotSuggestionFromTheGrid`, `takenAndOwnCellsCannotBeChosen`, `aSwapCellExplainsBothMustAgree`, `sendIsDisabledUntilSomethingIsChosen`, `theNoteIsLimitedToTwoHundredCharacters`.
- [ ] **Step 2: Run** `npx jest src/features/chefPlanRequests` — Expected: new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/features/chefPlanRequests` and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): chef accepts, rejects or suggests a change on a plan request`

---

### Task 11: Chef answers a swap question

**Files:**
- Create: `features/chefPlanRequests/screens/ChefPlanSwapQuestionScreen.tsx`
- Modify: `app/navigation/ChefRootNavigator.tsx` (register)
- Test: `features/chefPlanRequests/screens/ChefPlanSwapQuestionScreen.test.tsx`

Screen (board "16. Other chef: swap question, yes or no"): title `Swap question`; `` `${customerLine} asks` `` and the question `` `Can you cook on ${to slot title long} instead of ${from slot title long}?` ``; two cards: `You accepted` (or `Asked of you` when that meal is still `WAITING_CHEF`) with the from-slot title and `` `${itemName} × ${quantity}` ``, and `New day` with the to-slot title and the same dish; info `` `Same dish, same price, every week of the plan. If you say no, your ${from long day} meal stays as it is. No answer in time counts as no.` ``; a warning tag `` `Answer by ${formatDeadline(answerBy)}` ``. Buttons: primary `` `Yes, move to ${to long day}` `` → `answerSwap(..., 'YES')`; outline `` `No, keep ${from long day}` `` → `NO`. After either go back to the requests list with a toast (`Moved` / `Kept as it was`). If the question is no longer in `swapQuestions`: `This swap question is closed.` and a button `Back to requests`. Errors show the server message; a 409 refetches.

- [ ] **Step 1: Write the failing tests**: `asksToMoveFromOneSlotToTheOther`, `yesAnswersYesAndGoesBack`, `noAnswersNo`, `aClosedQuestionSaysSo`, `fullKitchenErrorIsShown` (server message of a `409 CHEF_FULL`).
- [ ] **Step 2: Run** `npx jest src/features/chefPlanRequests/screens/ChefPlanSwapQuestionScreen.test.tsx` — Expected: fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/features/chefPlanRequests` and `npx tsc --noEmit --pretty false` — Expected: green, clean.
- [ ] **Step 5: Commit** — `feat(app): chef answers a swap question`

---

### Task 12: Version 1.36.22 and whole-app check

**Files:**
- Modify: `android/app/build.gradle` (versionCode `122`, versionName `"1.36.22"`), `features/chefProfile/screens/ChefProfileScreen.tsx` (`CHEF_APP_VERSION = '1.36.22'`), `features/customerSettings/domain/customerSettingsChildModel.ts` (`CUSTOMER_APP_VERSION = '1.36.22'`), `KUSHIRAVI_VERSION.md` (new section in the file's style: `### Version 1.36.22 - make your own meal plan, 1 Dec 2026`, 6 lines: customer screens, chef screens, hidden unless the server switch is on, needs subscription-service with PR #721 deployed and its routes published, payment for a custom plan not open yet, commit range)
- Modify if it exists: `scripts/p119-apim-contract-coverage-check.mjs` inputs or its manifest, only if `npm run check:p119` fails because of the new routes; follow that script's own convention and say what you added.

- [ ] **Step 1:** Make the version edits and the notes.
- [ ] **Step 2: Run the whole app suite:** `npx jest` — Expected: all suites pass. `npx tsc --noEmit --pretty false` — Expected: no errors. `npx eslint src/features/customPlans src/features/chefPlanRequests src/features/customerSubscription src/features/chefSubscription src/features/notifications src/features/chefShell src/app/navigation` — Expected: no new errors. `npm run check:p119` and `npm run check:p120` — Expected: pass, or report exactly what they say.
- [ ] **Step 3: Commit** — `App 1.36.22: make your own meal plan (customer and chef)`

---

## Not in this plan

- Paying for a custom plan, the first-meal date picker, and the started plan's merged schedule: they need server release 2.
- A "Repeat this plan" button on an ended plan.
- Building or installing the APK (one build after this plan).
