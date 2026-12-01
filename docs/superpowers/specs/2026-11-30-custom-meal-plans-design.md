# Custom meal plans (made by the customer, many chefs) — design

Date: 30 Nov 2026. Status: draft, waiting for the owner's approval. No code yet.

Screens: https://claude.ai/artifact/ARkUbRBuXPtDHsmvzPur61 (16 boards, approved by the owner on 30 Nov). Source copy: `design-review/custom-meal-plans/`.

Scope: the Craves customer + chef app (`apps/mobile`) and the backend services. Not the rider app, not the website.

## 1. What and why

Today a meal plan is made by one chef. The customer can only take it or leave it.

New: the customer makes their own plan. For each day, Monday to Saturday, and each meal (breakfast, lunch, dinner) they pick a chef near them and one dish from that kitchen. The request goes to every chef in it. Chefs accept, reject, or suggest a change. When every chef has accepted, the customer pays and the plan starts. Plans made by chefs stay exactly as they are.

Why: customers want their own mix of dishes and chefs across the week, not a fixed menu from one kitchen.

## 2. Goals, non-goals, anti-goals

Goals
- A customer can build, send, follow and pay for a plan with a different chef per meal.
- A chef can answer each of their meals: accept, reject, or suggest another dish, day or meal slot.
- After payment the plan behaves like a chef plan: orders reach chefs at the usual times, pause, skip, cancel, and "day added at the end / refund" when a chef cancels a day.
- One payment for the customer, however many chefs.

Non-goals (this version)
- Editing a request after it is sent. The customer cancels it and sends a new one.
- Sunday meals.
- Automatic renewal. A custom plan ends after its length; the customer repeats it.
- Push notifications. Notices are in-app only, like the rest of the app today.
- The website. The rider app.
- "Pick a similar dish when a chef cancels a day" and the 5 minute accept timer. Both are separate features, designed after this one.

Anti-goals (would make it a failure even if it works)
- Any change in behaviour or money for today's chef-made plans.
- The customer paying more than once, or paying before every chef has accepted.
- Requests that never settle. Every waiting step has a deadline.

## 3. How meal plans work today (main `df5a6bdfd`, 30 Nov)

- `subscription_plan` has one `chef_identity_id`. `customer_subscription` has one `chef_identity_id`. A plan has a weekly schedule of items: `(menu_item_id, quantity, iso_day_of_week, meal_slot_code)`.
- A chef plan goes `DRAFT → PENDING_APPROVAL → ACTIVE` (admin approves), then appears in Explore.
- `SubscriptionService.createSubscription` checks: plan active and accepting subscribers, capacity (`CapacityService.isPlanBookable`), start date, address within 10 km of the chef. It creates the subscription as `PENDING_PAYMENT` and takes a capacity hold.
- Capacity ("Daily limits") is per chef, weekday and meal slot (`chef_capacity_rule`), with optional per-dish limits.
- Billing: one invoice per subscription per bill (7, 14 or 28 days). Payment is one Cashfree order per invoice (`integration-service`, `SubscriptionPaymentService`, order id `CRVSUB_<invoiceId>`). The app pays through `/api/v1/subscription-payments/subscriptions/{subscriptionId}`.
- Orders: the subscription service emits `SUBSCRIPTION_ORDER_REQUESTED` with one `chefIdentityId`; the order service creates the order for that chef.
- Chef cancels a day: `/api/v1/subscriptions/{id}/day-credits/{creditId}/choice`. The refund choice switch is off in production, so the day is added at the end.
- The price of a chef plan is one amount per bill. There is no delivery fee line.

So everything after "subscription exists" assumes one chef per subscription.

## 4. The rules (agreed with the owner)

Building
- Length: 1 week, 2 weeks or 1 month (28 days). The same Monday–Saturday menu repeats every week.
- Per day the customer may add a meal for any of breakfast, lunch, dinner. Days and slots may stay empty. At least one meal in the plan.
- Each meal = one chef + one dish + a quantity (1 or more).
- The chef list for a meal shows only chefs who can deliver to the chosen address (same 10 km rule as chef plans), whose kitchen is visible to customers, and who have a daily limit set for that weekday and slot with room left. A chef with no room is shown greyed out.
- The dish list shows every dish of that kitchen that is on sale, except dishes whose per-dish daily limit for that weekday and slot is zero. Dishes have no "meal slot" field today and this design adds none.
- Price = sum of (dish menu price × quantity) per week × number of weeks. Delivery is included in that price; there is no separate delivery line. (Owner, 30 Nov: "the delivery charge and all included in the meal plan price only".)
- No start date is chosen when sending. The customer picks the first-meal date later, on the pay screen (owner, 30 Nov). This way slow answers can never break the date.
- Sending costs nothing. No payment yet.

Chefs answer
- Each chef sees only their own meals in the request, the customer's first name and area, and the length, with the line "Starts within a week after every chef accepts". They do not see who the other chefs are.
- Per meal the chef picks one: Accept, Reject, or Suggest.
- A chef has 24 hours from the moment a meal is put to them. No answer counts as Reject.
- Suggest is allowed once per meal. A suggestion changes the dish, or the day, or the meal slot (one suggestion may change dish and day/slot together).

Suggestion to a free slot, or another dish
- The customer has 24 hours to pick: accept the change, choose another chef for that meal, or cancel the whole request. No answer = the request is cancelled.
- Choosing another chef here uses that meal's one replacement (see Reject).
- Accepting a dish change re-prices the plan. Accepting counts as that chef's acceptance of the meal.

Suggestion to a slot that another chef holds (swap)
- The chef sees other chefs' slots only as "Taken". Choosing one makes it a swap.
- A swap may target a meal that is still waiting for its chef or already accepted. A meal that is itself in a suggestion, in another swap, or rejected cannot be chosen until it settles; the grid shows it as "Taken" and not selectable.
- When the target meal was still waiting for its chef, that chef's "yes" to the swap also accepts the meal on its new day and slot. Their "no" leaves their original meal as it was: still waiting, and they get a fresh 24 hours to answer it (the original deadline may already have passed while the swap was being decided).
- The customer answers first (24 hours). "No" means the asking chef must now accept the original meal or reject it (24 hours).
- "Yes" puts the question to the other chef: yes or no only, 24 hours, no answer = no. They cannot make a suggestion of their own. Their already-accepted meal stays accepted while they decide.
- Other chef "yes": the two meals exchange day and slot; both count as accepted. Other chef "no": same as the customer saying no.

Reject
- When a chef rejects a meal (or runs out of time), the customer gets one chance, 24 hours, to pick another chef and dish for that same day and slot. The other meals keep their answers meanwhile.
- The new chef gets the same 24 hours and the same three choices.
- The whole request is rejected, and every chef is told, when: the customer does not use the chance in time, or the replacement chef also rejects, or a second chef rejects after the one chance for that meal is used. The chance is per meal: each meal may be replaced once.

Pay and start
- When every meal is accepted the customer has 24 hours to pay. Not paid in time = the request ends and chefs are told.
- On the pay screen the customer picks the first-meal date with the same date picker and the same allowed dates as a chef plan today (the next 7 days).
- After payment the plan is active and behaves like a chef plan (section 6.4).

When the length is over (owner, 30 Nov)
- The plan ends. It does not bill again by itself.
- Days added at the end because a chef cancelled a day are still delivered after the last week, by that chef.
- The ended plan shows a "Repeat this plan" button. It opens the builder filled with the same meals; the customer sends it as a new request and chefs answer again.

Cancel
- The customer may cancel the request at any time before paying. Chefs are told.

## 5. Approaches considered

A. One hidden plan per chef, grouped — chosen.
When the request is fully accepted, the server creates, for each chef, a private plan (their meals only) and one subscription to it, all carrying the same group id. Everything that exists today (daily limits, order sending, pause, skip, day credits, billing) keeps working per subscription, unchanged. New work: the request and its answers, the grouping, one payment covering the group's invoices, and group-wide pause/cancel. Chosen because live code that handles money and capacity is not touched.

B. One subscription with a chef on every meal.
A cleaner model and one payment for free. But about a dozen places read "the chef of this subscription" (capacity, order events, day credits, chef lists, the 10 km check). All would change, and today's chef plans would run through the changed code. Rejected: too much risk to working plans.

C. No subscription; create ordinary scheduled orders for each meal.
Rejected: loses pause, skip, day credits and the weekly bill, which the owner wants to behave like chef plans.

The owner left the technical approach to the designer; A is the designer's pick.

## 6. Design (approach A)

### 6.1 New data (subscription-service, new migration)

- `plan_request`: id, customer, delivery address, length (`WEEKLY` / `FORTNIGHTLY` / `MONTHLY`), first-meal date (empty until the customer pays), status, pay-by time, group id (set when started), price snapshot, timestamps.
  Status: `WAITING` (some meal not settled) → `READY_TO_PAY` → `STARTED`; or `REJECTED`, `CANCELLED` (by customer), `EXPIRED` (a customer or payment deadline passed).
- `plan_request_meal`: request, weekday, meal slot, chef, menu item, quantity, unit price snapshot, dish name snapshot, status, answer-by time, `replacement_used`, `suggestion_used`.
  Status: `WAITING_CHEF`, `ACCEPTED`, `SUGGESTED` (waiting for the customer), `SWAP_ASKED` (waiting for the other chef), `REJECTED` (waiting for the customer's replacement), `REPLACED` (closed, a new row took its place).
- `plan_request_suggestion`: meal, proposed menu item and price, proposed weekday and slot, optional note (max 200 characters), the other meal when it is a swap, status, timestamps.
- `plan_request_event`: who did what and when (audit trail), like the existing `*_audit` tables.
- `subscription_plan` gets `visibility` (`PUBLIC` default, `PRIVATE`) and `group_id`. `customer_subscription` gets `group_id`. Private plans never appear in Explore, in search, or in the chef's "Your plans" list.

### 6.2 Server rules

- All new behaviour sits behind one switch, off by default: `CRAVES_SUBSCRIPTION_CUSTOM_PLANS_ENABLED`. A deadline worker has its own switch, like `DayCreditDeadlineWorker`.
- The three waiting times (chef answer, customer answer, payment) are settings, default 24 hours each.
- Sending a request validates everything in section 4 again on the server, snapshots dish names and prices, and limits a customer to one open request at a time.
- Chef Accept checks that chef's capacity for that weekday, slot and dish for the whole length. If there is no room the accept is refused with a clear message, and the chef may suggest or reject instead.
- Prices are fixed at the moment of sending. A later menu price change does not alter an open request. Only an accepted dish suggestion changes the price.
- If a chef's kitchen stops being visible, or a dish is taken off sale, while a request is open, that meal is treated as rejected by the chef.
- `READY_TO_PAY` creates nothing yet. When the customer has picked the first-meal date and continues to payment: in one transaction, create per chef a `PRIVATE` plan in status `ACTIVE` (no admin approval: every dish is already an approved menu dish), its weekly schedule, and a `PENDING_PAYMENT` subscription with the existing capacity hold and today's hold time. Plan amount per chef = that chef's meals for one bill. If a capacity hold fails here, nothing is created and that meal follows the reject path.
- If the customer leaves payment unfinished, today's rules release the holds; they may start payment again any time before the pay-by time, with the same or another date.
- The group payment uses the same payment provider routing as today's meal plan payment. Build it for the provider that production routes meal plans to (check at release 2 planning); the other provider is not required in this version.
- Payment: a new endpoint creates one provider order for the sum of the group's open invoices. When it is paid, each invoice in the group is marked paid through the existing payment-status path, which activates each subscription as it does today. Partial payment of a group is not possible.
- Not paid by the pay-by time: the group's subscriptions are cancelled, holds released, request `EXPIRED`.
- No renewal: a group's subscriptions are billed once, for the chosen length, and must never get a second invoice. They end after their last service date, including any days added at the end. How the existing billing job is kept away from them is the builder's call.
- "Repeat this plan" is only a new request pre-filled from the ended one; the server treats it as any new request (prices and availability are read fresh).

### 6.3 API (names are the builder's call; shape is fixed)

Customer
- List eligible chefs for address + weekday + slot. List a kitchen's dishes for a slot.
- Create request. Get my open request with every meal's state and deadline. Cancel request.
- Answer a suggestion: accept, replace chef (with the new chef and dish), or cancel.
- Replace the chef of a rejected meal.
- Pay the group.

Chef
- List my plan requests (to answer, waiting for others, closed). Get one.
- Answer a meal: accept, reject, suggest (dish and/or weekday + slot, optional note).
- For suggest: get the customer's week as Free / Taken / Yours per slot, without other chefs' names.
- Answer a swap question: yes or no.

New routes must be published on the production gateway, like every other route.

### 6.4 After the plan starts

- The app shows the group as one plan ("Your own plan") with one schedule built from all its subscriptions.
- Pause, resume and cancel act on every subscription in the group together, with today's rules and limits.
- Skip a meal, and "chef cancelled a day", act on the one subscription that owns that meal, exactly as today.
- Chefs see these meals in their orders like any other meal plan order. Earnings and the Craves fee follow today's meal plan rules; nothing new.

### 6.5 Notices (in-app, existing notification service)

The subscription service sends no notices today, so this needs a new internal call from it to the notification service.

- Chef: new request; swap question; request closed (rejected, cancelled, expired); plan started.
- Customer: a chef accepted; a chef needs your answer; a chef said no; all chefs accepted, pay now; request ended and why.

### 6.6 App

Customer (`apps/mobile/src/features/customerSubscription`), screens 1–11 on the canvas
- Explore: "Make your own plan" card. Builder, chef picker, dish picker, check-and-send.
- My plans: a request card; request status; answer a dish suggestion; answer a swap; replace a chef; pick the first-meal date and pay (reuses the existing date sheet, payment screen and interrupted-payment recovery).
- An ended custom plan (My plans and History) shows "Repeat this plan". This button is not drawn on the canvas.
- The app refreshes the open request when the screen opens and on pull-to-refresh; no live connection.

Chef (`apps/mobile/src/features/chefSubscription`), screens 12–16
- Menu › Meal plans: "Plan requests" row with a count. Requests list. One request with Accept / Suggest / Reject per meal. Suggest sheet with the Free / Taken / Swap grid. Swap question screen.

The whole feature is hidden in the app until the server says the switch is on.

## 7. Releases

1. Server: requests, answers, suggestions, swap, deadlines, notices. Switch off.
2. Server: start (private plans, grouped subscriptions, group payment), group pause/cancel.
3. Customer app screens.
4. Chef app screens.

Each release gets its own plan. Server releases are tested against a local database before deploy; app releases are checked on the phone with test accounts (there are no real users yet). Production deploys and switches are done with the owner.

## 8. Who decided what

Owner
- Customer picks chef and dish per day, Monday to Saturday; chef plans stay.
- Plan repeats like chef plans: 1 week, 2 weeks or a month.
- A chef may suggest another dish, day or meal slot. A swap with another chef's slot is allowed.
- One rejection rejects the whole plan (after the one replacement chance below, which the owner accepted as part of the flow).
- Delivery is included in the plan price.
- The first-meal date is picked at payment, not when sending.
- When the length is over the plan ends; the customer repeats it with a new request. No automatic renewal.
- The 8-step flow and the 16 screens.

Designer's calls (owner saw them in the flow or screens and did not object; still open to change)
- Pay only after every chef accepts. Price = dish menu prices.
- 24 hours for each waiting step; no answer from a chef = reject; no answer from the customer = request ends.
- One suggestion per meal; the other chef in a swap answers yes or no only.
- One replacement chef per rejected meal.
- "Time" in "another day or time" means the meal slot, not a clock time.
- Quantity per meal.
- A swap may target a waiting or accepted meal; the other chef's "yes" also accepts it.
- Choosing another chef after a suggestion uses that meal's one replacement.
- The dish list is all on-sale dishes of the kitchen (no new "meal slot" setting for dishes).
- Chefs see first name and area only, and other chefs' slots only as "Taken".
- One open request per customer at a time.
- No admin approval for private plans.
- Approach A.

Left to the builder
- Table, column, endpoint and class names; how the group payment maps onto the provider order; where the group id is generated; exact notice wording beyond the screens; a read-only admin view of requests if support needs one.

## 9. Not checked while writing this

- Who pays the rider for meal plan deliveries today. With delivery included in the price, a custom plan has more separate trips than a chef plan for the same money. This is a business cost, not a build question.
- Whether the billing and order switches are on in production today. The design relies on them working as they do for chef plans.
