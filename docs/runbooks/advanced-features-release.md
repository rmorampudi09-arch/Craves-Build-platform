# Release: cancel and refunds, order changes, party orders, scheduled orders, push and smart search

This page is the order of work for one release. How to build, deploy, check and roll back one app is in `deploy-container-apps.md`; smart search is in `dish-search.md`. Everything new is off, or refuses politely, until its setting below is in place.

**Never release the Android app before the server.** Production already reports every advanced feature as available (`GET /api/v1/advanced/features`), so app 1.36.58 shows its new buttons as soon as it is installed.

## Database changes

Take a database backup first. None of these can be undone by going back to the old image; all of them only add tables and columns, so the old image keeps working beside them.

| Service | Migrations |
|---|---|
| integration-service | V212 (part refunds) |
| order-service | V47 (customer cancel, order changes), V48 (note for the chef), V49 (party orders), V50 (coupon limited to a payment method) |
| advanced-features-service | platform V2 (messages to order-service), bulk-orders V2 (the paid order of a party request), semantic-search V2 (the dish index) |

## Deploy order

1. `integration`: it must know part refunds before anyone can ask for one.
2. `order`.
3. `catalog`: the dish feed that the search index is filled from.
4. `advanced`.
5. `notification`.
6. `web`: the texts of the refund and privacy pages.
7. `admin` (same source, `Dockerfile.admin`): staff screens for order problems, party rules, partners, companies and coupons. `craves.in/admin` sends staff to this app, so without it nobody can save the rules below.

## Settings

Add settings with `az containerapp update --set-env-vars`, and write each one into the archived app definition as well.

| App | Setting | Value | What it switches on |
|---|---|---|---|
| `advanced` | `CRAVES_ADV_ORDER_INTERNAL_BASE_URL` | order-service's address inside the environment | agreed changes, dispute refunds and notices reach order-service |
| `advanced` | `CRAVES_INTERNAL_SERVICE_SECRET` | secret reference | the caller check on both sides; must equal `CRAVES_ADVANCED_INTERNAL_SECRET` on `order` |
| `order` | `CRAVES_ADVANCED_CHECKOUT_OPTIONS_ENABLED` | `true` | dish choices in the bill |
| `order` | `CRAVES_ADVANCED_CHECKOUT_BATCH_HOLDS_ENABLED` | `true` | small batches in the cart |
| `order` and `integration` | `CRAVES_ADVANCED_CHECKOUT_COMPANY_SHARE_ENABLED` | `true` | a company pays part. `integration` first: it splits the money |
| `integration` | `CRAVES_ADVANCED_INTERNAL_BASE_URL`, `CRAVES_ADVANCED_INTERNAL_SECRET` | the `advanced` app's address inside the environment, and the same secret as on `order` | with company share: `integration` asks `advanced` for the company's part |
| `order` | `CRAVES_ADVANCED_CHECKOUT_PARTY_ORDERS_ENABLED` | `true` | paying for a party request |
| `order` | `CRAVES_SCHEDULED_ORDER_DEFAULT_ENABLED` | `true` | "schedule this order" for kitchens without their own rule: 2 hours to 7 days ahead |
| `integration` | `CRAVES_SCHEDULED_PAYMENT_GUARD_ENABLED` | `true` | with scheduling: a booked time that has passed can no longer be paid |
| `order` | `CRAVES_KITCHEN_LOAD_MINUTES_PER_OPEN_ORDER` and `CRAVES_KITCHEN_LOAD_MAX_EXTRA_MINUTES` | `5` and `60` | "kitchen is busy": 5 extra minutes for each open order, at most 60 |
| `notification` | `CRAVES_NOTIFICATION_PUSH_ENABLED` and `CRAVES_NOTIFICATION_DELIVERY_WORKER_ENABLED` | `true` | a push copy of every in-app notice. The worker was off on 23 Dec 2026; messages that waited longer than a day are not sent when it is switched on |
| `advanced` | search settings | `dish-search.md` | smart search and Ask Craves |

## Refunds: real money, switched on in four steps

On 23 Dec 2026 the whole refund chain was off in production: when a chef declines a paid order, nothing is sent back by itself and somebody has to refund it in Razorpay's dashboard. The app's cancel button must not be released before all four steps are done. The Service Bus subscriptions `integration-service-refund-requested` and `order-service-refund-status-changed` already exist.

1. **Count what is waiting.** Order-service keeps `REFUND_REQUESTED` rows that it may not publish yet, and logs `OUTBOX_BLOCKED_EVENT_TYPE ... eventType=REFUND_REQUESTED count=<n>` every minute while there are any. All of them are refunded as soon as step 4 is done, so read that list with the owner first. Without such a line nothing is waiting. One request waited from 27 Nov 2026 until the evening of 3 Dec; since then nothing waits (checked in the logs up to 23 Dec).
2. **Listen, without paying.** `integration`: `CRAVES_REFUND_CONSUMER_ENABLED=true`, `CRAVES_REFUND_STATUS_PUBLISHER_ENABLED=true`. `order`: `CRAVES_REFUND_STATUS_CONSUMER_ENABLED=true`.
3. **Look at the readiness report**: `GET /internal/v1/refund-production-readiness` on `integration`, from inside the environment, with the internal secret in `X-Craves-Internal-Secret`. Its `blockers` must be empty. It names old refunds with an unknown outcome, which have to be settled first.
4. **Pay.** `integration`: `CRAVES_REFUND_PRODUCTION_RECONCILIATION_APPROVED=true`, `CRAVES_REFUND_RECONCILIATION_ENABLED=true`, `CRAVES_REFUND_PRODUCTION_PROVIDER_EXECUTION_APPROVED=true`, `CRAVES_REFUND_PROVIDER_EXECUTION_ENABLED=true`. Then `order`: `CRAVES_DOMAIN_EVENT_ENABLED_TYPES` = today's value plus `REFUND_REQUESTED,ORDER_CANCELLED`. The service refuses to start when an `ENABLED` is set without its `APPROVED`.

Check with one small real order: cancel it before the chef accepts, see the refund in Razorpay, and see `REFUNDED` on the order.

## Rules that staff must save once

These have no default on purpose. Until they are saved the feature answers "not open yet".

| Rule | Where | Proposed value |
|---|---|---|
| Days in which a customer can report a problem | Admin, order problems | 3 days (72 hours) |
| Party orders | Admin, party orders | from 10 portions, 24 hours' notice, up to 30 days ahead, paid in full (`depositPercent` 100: checkout always charges the full amount) |
| Partner offers | Admin, partners | real partners only |
| Companies | Admin, companies | real companies only, with what they pay and when |

To keep one feature hidden in the app, set `CRAVES_ADV_<FEATURE>_ENABLED=false` on `advanced` (for example `CRAVES_ADV_BULK_ORDERS_ENABLED`, `CRAVES_ADV_CORPORATE_MEALS_ENABLED`, `CRAVES_ADV_PARTNER_OFFERS_ENABLED`). This also closes its staff screens.

## Check, one feature at a time

1. Cancel: place a small order, cancel it before the chef accepts. The order says cancelled, the refund appears in Razorpay, and the chef's list no longer has it.
2. Order change: ask for one portion less, accept as the chef. The order shows the new total, and only the difference is refunded.
3. Problem: report one on a delivered order, answer it as staff with a part refund.
4. Party request: ask, price it as the chef (a notice arrives), pay, and see one scheduled order in the chef's list.
5. Push: with the app closed, a new order rings on the chef's phone, and a tap opens it.
6. Search: "veg paneer under 200" shows only vegetarian dishes under ₹200.

Look for `CRAVES_ALERT` in the logs of `order`, `advanced` and `integration` after each one. `ORDER_MESSAGE_REFUSED` means that a person has to finish a change or a refund by hand.

## Switch off

Remove the setting. Orders, refunds and holds that already started are finished by the service. To stop refunds, set `CRAVES_REFUND_PROVIDER_EXECUTION_ENABLED=false` on `integration`: nothing new is sent to Razorpay, requests wait, and refunds that were already sent are still followed up.
