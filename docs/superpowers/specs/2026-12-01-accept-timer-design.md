# Chef accept timer: 5 minutes + last 30 seconds — design

Date: 1 Dec 2026. Status: draft, waiting for the owner's approval. No code yet.

Screens: https://claude.ai/artifact/L514hCFUVHQxbS1w2QEZir (6 new boards beside 2 screenshots of today's app; approved by the owner on 1 Dec). Source copy: `design-review/accept-timer/`.

Scope: order-service and the Craves customer + chef app (`apps/mobile`). Not the rider app, not the website.

## 1. What and why

When a customer pays for an order, the chef must accept it. Today the chef has 30 minutes, the customer sees only "Waiting for the chef", and a silent chef means a long wait before the automatic cancel and refund.

New: the chef has 5 minutes. Both the chef and the customer see the countdown. When the 5 minutes are over the chef gets a last 30 seconds. Still no answer: the order is cancelled and the customer is refunded in full.

Why: a customer should know within minutes whether the food is coming, and should see that the wait has an end.

## 2. Goals, non-goals, anti-goals

Goals
- One deadline, 5 minutes 30 seconds after payment; the last 30 seconds are a separate, visible "last chance" phase.
- The customer sees the countdown on Order details, in the steps card, before "Chef accepted".
- The chef sees the countdown on the new-order card (Home, Orders list, order detail), a red last-30-seconds state with ringing and vibration, and a notice when an order was missed.
- No answer in time: the order is cancelled, the refund starts, and both sides are told plainly why.
- The length of both phases is a server setting. The apps never hard-code 5 minutes or 30 seconds.

Non-goals (this version)
- Push notifications to a chef whose app is closed. They are not live today; this design does not add them.
- Meal plan orders. They keep their own rule: the chef answers by one hour before the meal.
- The small floating order bubble on the customer Home screen.
- The website.

Anti-goals
- Changing what happens in production the moment the code is deployed. The new timing starts only when the setting is changed.
- A countdown that depends on the phone's clock being right.
- An order cancelled while the chef's Accept was already on its way: the server's clock decides, and an Accept that arrives before the deadline wins.

## 3. How it works today (main `df5a6bdfd`, app 1.36.20)

- `PaymentCallbackService` moves a paid order to `CHEF_ACCEPTANCE_PENDING` and sets `chef_acceptance_expires_at = now + craves.chef-acceptance.timeout-minutes` (default 30; whole minutes only).
- `ChefAcceptanceWindowWorker` runs every 30 seconds when `CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED` is on (default off; the production value was not checked). It sends reminders at 10 and 20 minutes and, at the deadline, `ChefAcceptanceResolutionService.timeoutExpiredOrder` sets the order to `CHEF_REJECTED` with code `CHEF_ACCEPTANCE_TIMEOUT` and requests the refund.
- The order API already returns `chefAcceptanceExpiresAt`.
- Chef app: `RespondTimer` shows "Respond in 4:32" with a bar on Home, the Orders list and the order detail.
- Customer app: `customerOrderJourney.ts` shows "Waiting for the chef — The chef will confirm your order shortly." with the steps Awaiting chef / Chef accepted / Ready for pickup. It does not read the deadline. A timed-out order shows "Chef declined".
- Meal plan orders (`order_source = 'SUBSCRIPTION'`) set their own deadline in `SubscriptionOrderRepository`.

So cancel-and-refund exists. What is new: shorter timing in seconds, the last-chance phase, the customer's timer, and the chef's last-chance and missed states.

## 4. Rules

- The clock starts when payment is confirmed (as today).
- Phase 1 lasts `window-seconds` (300). Phase 2, last chance, lasts `last-chance-seconds` (30). The order's deadline is the end of phase 2.
- The chef may accept or reject at any moment before the deadline, in either phase.
- At the deadline with no answer the order is cancelled as a time-out and the refund is requested, exactly as today's time-out does.
- The cancel must land within about 5 seconds of the deadline. Until the app sees the new status, a countdown that reached 0:00 shows "Checking with the kitchen…", never a negative or frozen time.
- Applies to orders paid through checkout. Meal plan orders are untouched.
- The 10 and 20 minute reminders do not apply to an order with a last chance. Instead the chef gets one in-app notice when the last chance begins. With `last-chance-seconds = 0` there is no last chance and the minute reminders still apply.

## 5. Approach

One sensible way: keep today's mechanism and extend it. A second, separate timer system would duplicate the cancel-and-refund path that already works and is tested; changing the meaning of `timeout-minutes` in place would change production at deploy.

## 6. Design

### 6.1 Server (order-service)

- New settings under `craves.chef-acceptance`:
  - `window-seconds` from `CRAVES_CHEF_ACCEPTANCE_WINDOW_SECONDS`, default `0`. `0` means "use `timeout-minutes` exactly as today, no last chance". A positive value switches the new timing on.
  - `last-chance-seconds` from `CRAVES_CHEF_ACCEPTANCE_LAST_CHANCE_SECONDS`, default `30`. Used only when `window-seconds` is positive.
  - Production target: `window-seconds = 300`, `last-chance-seconds = 30`, and `worker-fixed-delay-ms = 5000` (the setting exists; today 30000).
- When the new timing is on, `PaymentCallbackService` sets `chef_acceptance_expires_at = now + window + last chance` and stores when the last chance begins (new nullable column `chef_acceptance_last_chance_at`, new migration; check the next free order-service version before writing it).
- The order API (customer and chef) returns a `chefAcceptance` object with `requestedAt`, `expiresAt`, `lastChanceAt`, `serverTime` and `rejectionCode`, each omitted when null. Status `CHEF_ACCEPTANCE_PENDING` with a deadline: the three times plus `serverTime` (the server's time, milliseconds) so the apps can count down without trusting the phone clock. Any other status with a rejection code (`CHEF_REJECTED` and the refund statuses after it): the three times plus `rejectionCode`. Otherwise no object. `chefAcceptanceExpiresAt` stays on the chef view.
- The customer's order response must let the app tell a time-out from a chef's decline (expose the existing rejection code if it is not already there).
- Worker: for an order with `chef_acceptance_last_chance_at`, skip the 10/20 minute reminders and record one in-app notice to the chef when the last chance begins: title `Last 30 seconds`, body `Accept order #<short number> now or it is cancelled.` (seconds taken from the setting). Recorded once per order, like today's reminders.
- Time-out handling, refund and events are unchanged.
- Existing orders and orders created while `window-seconds = 0` behave exactly as today.

### 6.2 Customer app

- Read the `chefAcceptance` object: `requestedAt`, `expiresAt`, `lastChanceAt`, `serverTime`, `rejectionCode`.
- Order details, status `CHEF_ACCEPTANCE_PENDING`:
  - Before the last chance: title `Waiting for the chef`, text `The chef has 5 minutes to accept your order.` (computed from `requestedAt` and `lastChanceAt`), timer row `4:32 left for the chef to accept` with a bar inside the steps card, pill `No answer in time? You get a full refund.`
  - Last chance: title `Still waiting`, text `The chef gets a last 30 seconds to accept.`, red timer `0:24 last chance for the chef`, pill `No answer: the order is cancelled and fully refunded.`
  - At 0:00 until the status changes: `Checking with the kitchen…`
  - No `chefAcceptance.lastChanceAt` (no last-chance phase): one calm countdown to the deadline, no last-chance state. No `chefAcceptance` at all (older server): today's screen.
- Time-out: title `Order cancelled`, text `The chef did not accept in time.`, first step shows `No answer`, block `Refund in progress — ₹<total> is going back to the way you paid.`, button `Find another kitchen` (opens Home). A chef's own decline keeps today's "Chef declined" text.
- While an order is waiting for the chef, refresh it every 5 seconds (today's 30 second refresh is for delivery).

### 6.3 Chef app

- `RespondTimer` and the new-order card:
  - Colours follow the phases, not fixed minutes: green while more than 2 minutes of phase 1 remain, amber for the rest of phase 1, red in the last chance. Without `chefAcceptance` it behaves as today.
  - New-order card on Home as drawn: order number, items, amount, `4:32 left to accept`, Reject / Accept, and the line `No answer in 5 minutes: you get a last 30 seconds, then the order is cancelled and the customer refunded.` (numbers from the times).
  - Last chance: red card, tag `Last 30 seconds`, `0:24 then the order is cancelled`, and the phone rings and vibrates until the chef answers or the time ends, while the app is open. It follows the existing Sounds switch for the ring; vibration always.
- Missed order: a notice on Home `You missed order #<number>` with `There was no answer in 5 minutes 30 seconds. The order was cancelled and the customer was refunded.`, links `See it in Orders` and `Dismiss`. In Orders history such an order is labelled `Missed`, not "Rejected".
- While any order is waiting for an answer, the chef app refreshes new orders at least every 5 seconds when open.

### 6.4 Releases

1. Server: settings, column, API fields, last-chance notice. Deployed with `window-seconds = 0`: nothing changes.
2. App (one version, customer + chef): the screens above. Works with both the old and the new timing.
3. Switch-on in production (owner decides when): `CRAVES_CHEF_ACCEPTANCE_WINDOW_SECONDS=300`, worker delay 5000, and confirm `CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED` is on.

## 7. Risk the owner must weigh before switch-on

Push notifications are not live. A chef whose app is closed gets no sound and no banner. With 30 minutes that chef usually still answers; with 5 minutes 30 seconds that chef loses the order and the customer gets a cancel and a refund wait. The setting lets the timing be switched on, or shortened in steps (for example 10 minutes first), when the owner judges chefs are reachable.

## 8. Who decided what

Owner
- 5 minutes to accept, then a last 30 seconds, then cancel and refund.
- Timer shown to chef and customer; for the customer before "Chef accepted" in the order steps.
- The 6 screens.

Designer's calls (shown on the canvas or in this doc; open to change)
- One deadline of 5:30 with the last 30 seconds as a phase of the same clock.
- Normal orders only; meal plan orders keep their own rule.
- Ring and vibrate in the last 30 seconds; one in-app "Last 30 seconds" notice; the 10/20 minute reminders dropped for the new timing.
- Deploy changes nothing; a setting switches the new timing on.
- 5 second refresh while waiting; "Checking with the kitchen…" at 0:00.
- "Order cancelled / The chef did not accept in time." for a time-out, separate from "Chef declined".

Left to the builder
- Column and field names, where server time is carried, how the ring loop is played with the existing sound helper, exact colour thresholds within the phases.

## 9. Not checked while writing this

- Production values of the worker switch and the time-out setting.
- Whether the customer order response already carries the rejection code.
- How the chef app learns of a new order today (refresh interval or a live channel).
- Orders scheduled for a later time: whether they pass through the same payment step and so get the same deadline.
