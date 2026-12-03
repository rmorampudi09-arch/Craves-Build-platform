# Automatic chef and rider payouts through Cashfree

Owner's decision (3 Dec 2026): chef and rider payouts go out through Cashfree Payouts with nobody approving. RazorpayX was never connected and stays off.

Cashfree does the bank transfer; nothing else about the money changed. The amounts, holds, daily limits, journals and admin pages are the ones manual payouts already use (`docs/finance/MANUAL_CRAVES_SETTLEMENT.md`, `docs/riders/BACKEND.md`). The worker does the admin's clicks.

## What happens

- **Chefs.** A chef asks to withdraw (once a day, as before). Within five minutes the worker authorises it to the bank account the chef saved, sends it, and when the chef's bank confirms the credit records it paid with the UTR. A chef with no saved bank account, or a withdrawal over the limit, waits for an admin as before.
- **Chef UPI.** A chef may save a UPI ID instead of a bank account: `POST` the same bank-details request with the UPI ID in `accountNumber` and `accountNumberConfirmation` and no `ifsc`. The status answer then has no `lastFour` or `ifsc`; `bankName` is `UPI` and `branchName` is the masked ID. It is paid as a UPI transfer. RazorpayX bank validation skips it.
- **Riders.** From 9:00 IST the worker makes the day's withdrawal file, and on a Monday the weekly file, approves and sends them, and marks each payout paid with its UTR. A file an admin makes is never sent automatically, and the worker makes no second file of that kind for that day.
- **A payout that fails.** The account is wrong or the bank refused: the money goes back to the balance, the rider's payouts pause or the chef is put on hold, exactly as when an admin marks a failure. A bank or network fault is tried twice more first.
- **Cashfree balance empty.** Nothing fails. Payouts stop for an hour, the log carries `CASHFREE_PAYOUT_BALANCE_LOW`, and they go out once money is added.
- **Limit.** One transfer carries at most `CRAVES_CASHFREE_PAYOUT_MAX_TRANSFER_RUPEES` (25,000). Anything larger is left for an admin.

## Switching it on

All off by default; merging this changes nothing.

1. Cashfree dashboard (the account under contact@craves.in) → Developers → Payouts: create API keys, and under Two-Factor Authentication whitelist the server's outgoing address (the NAT address of the Container Apps environment).
2. Add money to the Payouts account.
3. integration-service secrets: `CRAVES_CASHFREE_PAYOUT_CLIENT_ID`, `CRAVES_CASHFREE_PAYOUT_CLIENT_SECRET`.
4. `CRAVES_CASHFREE_PAYOUT_ENABLED=true`, then `CRAVES_CASHFREE_PAYOUT_RIDERS_ENABLED=true` and/or `CRAVES_CASHFREE_PAYOUT_CHEFS_ENABLED=true`. Chefs also need manual settlement on (`CRAVES_MANUAL_SETTLEMENT_ENABLED`) and the bank-details form open (`docs/finance/BANK_ONBOARDING.md`); riders need `CRAVES_LEDGER_POSTING_ENABLED`.
5. Before the first real payout, send one small transfer to an account you own and see it marked paid. The request shape (account sent inline, no stored beneficiary) was written from Cashfree's documentation and has not been run against Cashfree.

To stop: set `CRAVES_CASHFREE_PAYOUT_ENABLED=false`. Transfers already sent still finish at the bank; mark them by hand from the same admin pages.

## Known limits

- No Cashfree webhook: the worker asks Cashfree every five minutes, and once an hour rechecks everything it recorded paid in the last seven days. Money a bank returns in that week is recorded as a reversal by itself (rider: payout failed, balance restored, payouts paused; chef: reversed, on hold). A return later than seven days is recorded by an admin with the existing Reverse action.
- A transfer Cashfree reports as sent with a UTR but never confirmed or returned is recorded paid after 72 hours.
- No check that the account belongs to the payee beyond what exists today (a chef types the number or UPI ID twice; an admin confirms a rider's account).
- Journal entries made by the worker carry actor SERVICE and a fixed id (`ca5f0000-0000-4000-8000-00000000c4ef` for chefs, the `Craves automatic payouts` admin for riders).
- Chefs are paid when they ask. Paying chefs on a timer without a request is not built.
- The web app's request check (`bank-onboarding-contract.ts`) accepts digits only, so a UPI ID cannot be saved from the website until the form is changed.
