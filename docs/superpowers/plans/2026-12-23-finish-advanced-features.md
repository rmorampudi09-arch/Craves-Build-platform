# Finish the 16 blocked advanced features

Goal: every item below works end to end (server, app, production switch), continuing from what is already on `main`. AI search runs on Azure AI Search.

## Rules for every part

- Read `AGENTS.md` and `docs/runbooks/live-runtime-safety.md` first. Flyway files are append-only. A new controller goes into the service's `live-runtime-lock.txt`.
- New behaviour ships off (or unreachable) until production is switched on; existing requests and answers stay valid (fields are only added).
- Money is integer paise in new code, never refunds more than was paid, and every money call is idempotent.
- No customer id, phone, note or token in logs. Service keys come from environment variables, never from source.
- Each part has tests. Database tests run against the local PostgreSQL 16.

## State of production on 23 Dec 2026 (read only)

| Item | Live state |
|---|---|
| `order` | d2f5d9e7f42c; publishes only CHEF_ACCEPTED_ORDER and ORDER_READY_FOR_PICKUP, so no refund leaves order-service |
| `advanced` | b56289584150; only the promotions switch is on |
| `integration` | e9b40cb51e6c; Razorpay production, no refund worker switch set |
| `notification` | a6771096f453; receipt email ON, push OFF |
| `referral` | 6d47888df723; withdrawals OFF |
| Azure OpenAI | `aoai-craves-prod` (South India), one deployment `vision` = gpt-4.1-mini. No embedding model, no Azure AI Search service |

## Part A. Money: cancel, order changes, refund requests (items 6, 11, 16)

One refund per kitchen order exists today and it is always the whole order (`ux_refund_chef_sub_order`). Two kinds are kept apart:

1. **Whole-order refund** (existing path). A customer can cancel while the order is `CHEF_ACCEPTANCE_PENDING`: `POST /api/v1/orders/{orderId}/cancel` sets `CANCELLED`, reason `CUSTOMER_CANCELLED`, and asks Finance for the full amount through the same outbox as a chef decline. After the chef accepts, cancelling is refused (`ORDER_ALREADY_ACCEPTED`); the customer can ask for an order change or, after delivery, a refund.
2. **Part refund** (new). Reasons `ORDER_CHANGED` and `DISPUTE_RESOLVED`. `order_schema.order_part_refund` holds one row per request (id = the amendment or dispute id, so a repeat does nothing). Order status never changes. The sum of part refunds plus a later whole-order refund never passes the order total. Finance keeps one row per request: the unique index then covers only the whole-order reasons.

Advanced calls `POST /internal/v1/orders/{orderId}/part-refunds` (shared secret) after an order change is accepted or a dispute is resolved with money, marks it applied, and retries from a worker until it is. Order views show the change and the refund. Orders paid with referral wallet money are refused with `REFUND_NEEDS_STAFF`, because their refund is split across several sources that only support the whole order.

Chef payouts need nothing new: a refund on a delivered order already holds the payout until staff decide who bears it (`finance_refund_responsibility`).

## Part B. AI search on Azure AI Search (items 8, 9)

Changed later on 23 Dec 2026: Azure refused to create the search service on this subscription, so the index was built inside `advanced` instead (`docs/runbooks/dish-search.md`). The rest of this part describes the first plan.

- Azure AI Search index `craves-dishes`: dish id (key), kitchen id and name, dish name, description, category, food type, spice level, price in paise, kitchen location (geography point), updated time and, when an embedding deployment is configured, a 512-dimension vector.
- Advanced fills it on a schedule from Catalog's public data (Catalog stays the authority) and removes dishes that are gone.
- Search asks the index for keyword + vector matches with filters and distance, then Catalog confirms each dish is sold and deliverable now, in index order. Index down or not configured: today's behaviour (staff phrases + Catalog text).
- "Ask Craves" keeps the chat provider as built (Azure OpenAI gpt-4.1-mini) to turn a chat into search words and filters, and then uses the same index.
- Start on the Free tier (50 MB, 3 indexes, no monthly charge). Basic only if the owner approves its price.

## Part C. Checkout gaps in order-service (items 6, 10, 12, 13, 14)

- Coupons: send the delivery address pincode, payment method and real delivery fee to `checkout-terms`, and accept those coupon types.
- Taste note: optional `chefNote` on checkout (200 characters), stored per kitchen order, shown to the chef and the customer.
- Party orders: an accepted quote becomes a normal checkout at the quoted prices for the event time, paid in full (deposit 100 %).
- Kitchen busy: minutes per open order from configuration.
- Scheduled orders: a default policy for kitchens without their own row, so staff need not enter one per kitchen.

## Part D. Push (item 15)

- notification-service sends a push for each in-app notice to the person's devices, respecting their PUSH preference.
- App: `@react-native-firebase/messaging`, permission asked after the first order, device registered at sign-in and removed at sign-out, tap opens the target.

## Part E. App screens (all items)

Approved canvases 1 to 3 are the design. Order: dish choices and meal hours; small batches; taste; schedule time; coupon types; smart search and Ask Craves; cancel, order changes, refund request; receipt email; partner offers; referral withdraw; team meals; party orders; push. Chef side: choices, batches, order changes, party quotes, dispute statements.

## Owner values (proposed; nothing is switched on in production without them)

| Value | Proposed |
|---|---|
| Cancel | full refund until the chef accepts |
| Refund request window | 3 days after delivery |
| Party orders | from 10 portions, 24 hours' notice, up to 30 days ahead, paid in full |
| Busy time | 5 minutes per open order |
| Schedule an order | 2 hours to 7 days ahead, paid when ordering, full refund if the chef says no |
| Referral cash-out | from ₹100; staff review above ₹10,000 a year |
| Partner offers, companies | real partners and companies from the owner; never invented |
| GST on paid add-ons and company share | the accountant confirms before the switch |

## Release order

1. Merge and deploy `integration`, then `order`, then `advanced`, then `notification` (each behind its switch).
2. Switch on one feature at a time, checking each live.
3. App 1.36.58 with the new screens.
