# Automatic chef and rider payouts through Cashfree

Owner's decision (3 Dec 2026): chef and rider payouts go out through Cashfree Payouts with nobody approving. RazorpayX was never connected and stays off.

Cashfree does the bank transfer; nothing else about the money changed. The amounts, holds, daily limits, journals and admin pages are the ones manual payouts already use (`docs/finance/MANUAL_CRAVES_SETTLEMENT.md`, `docs/riders/BACKEND.md`). The worker does the admin's clicks.

## What happens

- **Chefs.** A chef asks to withdraw (once a day, as before). Within five minutes the worker authorises it to the bank account the chef saved, sends it, and when the chef's bank confirms the credit records it paid with the UTR. A chef with no saved bank account, or a withdrawal over the limit, waits for an admin as before.
- **Bank accounts only (11 Dec 2026).** Cashfree does not pay to UPI from the Payouts wallet, so a UPI ID is refused wherever a payout account is saved (chef `POST /chef-onboarding/bank`, rider `POST /payout-account`, admin `PUT /riders/{id}/payout-account`: `UPI payouts are not available now...`). A chef's UPI ID saved earlier reads `VALIDATION_FAILED` with that message and is never paid; a rider's was set aside by V210, so the app asks for a bank account. A transfer Cashfree refuses for a reason that is not the payee's account (its own limits or settings) is never recorded failed: it is tried three times, then every `craves.cashfree.payouts.refused-retry-hours` (6), with `CRAVES_ALERT alert=CASHFREE_PAYOUT_REFUSED` in the log each time, until Cashfree pays it or an admin pays it by hand and marks it paid.
- **Whose account is it.** Before the first automatic payout to a saved account (a chef's bank account or UPI ID, a rider's payout account), the worker asks the payee's bank through Cashfree Secure ID: a one-rupee penny drop that returns the bank's name for the account and a match score against the payee's name. Score 85 or more: paid, and the answer is kept so the account is asked once. Lower, or a dead account: nothing is sent, the payout fails back to the balance, and the rider's payouts pause or the chef is held, with the reason. No answer yet: the payout waits. To be checked again, the payee saves the details again.
- **Showing the bank's name while typing.** `POST /api/v1/chef-onboarding/bank/name` (same body as saving bank details) and `POST /api/v1/rider/payout-account/name` (same body as `/payout-account`) save nothing and answer `{"status": "FOUND", "nameAtBank": "..."}`, or status `INVALID` (no such account), `LIMIT` (five accounts a day per person) or `UNAVAILABLE`. The screen shows the name and the person saves only if it is theirs. Details saved after being shown this way are paid without the score check above. Neither route is published on the gateway or used by a screen yet.
- **Riders.** From 9:00 IST the worker makes the day's withdrawal file, and on a Monday the weekly file, approves and sends them, and marks each payout paid with its UTR. A file an admin makes is never sent automatically, and the worker makes no second file of that kind for that day.
- **A payout that fails.** The account is wrong or the bank refused: the money goes back to the balance, the rider's payouts pause or the chef is put on hold, exactly as when an admin marks a failure. A bank or network fault is tried twice more first.
- **Cashfree balance empty.** Nothing fails. Payouts stop for an hour, the log carries `CASHFREE_PAYOUT_BALANCE_LOW`, and they go out once money is added.
- **Limit.** One transfer carries at most `CRAVES_CASHFREE_PAYOUT_MAX_TRANSFER_RUPEES` (25,000). Anything larger is left for an admin.

## Switching it on

All off by default; merging this changes nothing.

1. Cashfree dashboard (the account under contact@craves.in) → Developers → Payouts: create API keys, and under Two-Factor Authentication whitelist the server's outgoing address (the NAT address of the Container Apps environment).
2. Add money to the Payouts account.
3. integration-service secrets: `CRAVES_CASHFREE_PAYOUT_CLIENT_ID`, `CRAVES_CASHFREE_PAYOUT_CLIENT_SECRET`.
4. Secure ID (Verification Suite) on the same Cashfree account: enable Bank Account Verification and UPI penny drop, add balance, whitelist the same server address, and set `CRAVES_CASHFREE_VERIFICATION_CLIENT_ID` and `CRAVES_CASHFREE_VERIFICATION_CLIENT_SECRET`. These are not the Payouts keys. Without them nothing is paid automatically. `CRAVES_CASHFREE_VERIFICATION_REQUIRED=false` switches the check off and pays unchecked accounts; do that only as the owner's decision.
5. `CRAVES_CASHFREE_PAYOUT_ENABLED=true`, then `CRAVES_CASHFREE_PAYOUT_RIDERS_ENABLED=true` and/or `CRAVES_CASHFREE_PAYOUT_CHEFS_ENABLED=true`. Chefs also need manual settlement on (`CRAVES_MANUAL_SETTLEMENT_ENABLED`) and the bank-details form open (`docs/finance/BANK_ONBOARDING.md`); riders need `CRAVES_LEDGER_POSTING_ENABLED`.
6. Before the first real payout, send one small transfer to an account you own and see it marked paid. The request shape (account sent inline, no stored beneficiary) was written from Cashfree's documentation and has not been run against Cashfree.

To stop: set `CRAVES_CASHFREE_PAYOUT_ENABLED=false`. Transfers already sent still finish at the bank; mark them by hand from the same admin pages.

## Known limits

- **Chef withdrawals go out in runs, not at once.** `CRAVES_CASHFREE_PAYOUT_CHEF_RUN_TIMES` (default `10:00,18:00`, IST): a withdrawal asked for before a run time is sent at that run; one asked for after it waits for the next. A chef asks once a day, so twice a day is enough (owner, 8 Dec 2026). Transfers already sent are still followed at every look. Rider withdrawals keep their own daily run from 9:00.
- No Cashfree webhook: the worker asks Cashfree every five minutes, and once an hour rechecks everything it recorded paid in the last seven days. Money a bank returns in that week is recorded as a reversal by itself (rider: payout failed, balance restored, payouts paused; chef: reversed, on hold). A return later than seven days is recorded by an admin with the existing Reverse action.
- A transfer Cashfree reports as sent with a UTR but never confirmed or returned is recorded paid after 72 hours.
- The name check is Cashfree's score, 85 or more (`CRAVES_CASHFREE_VERIFICATION_MINIMUM_NAME_SCORE`). A real owner whose bank holds a very different spelling fails it and is paid by an admin by hand. Each check is charged by Cashfree, including one that fails.
- Journal entries made by the worker carry actor SERVICE and a fixed id (`ca5f0000-0000-4000-8000-00000000c4ef` for chefs, the `Craves automatic payouts` admin for riders).
- Chefs are paid when they ask. Paying chefs on a timer without a request is not built.
- The web app's request check (`bank-onboarding-contract.ts`) accepts a bank account number and IFSC only.
