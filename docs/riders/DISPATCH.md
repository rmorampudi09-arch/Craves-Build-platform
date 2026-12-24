# Craves Rider: how orders reach riders

29 Oct 2026 · Phases 4 and 5 · for Gopi, ops, and anyone who changes dispatch. It covers what riders can count on, how an order is offered, what riders choose, how fairness is measured, and what Craves will not build. The research behind it, with every source, is the project doc `rider-app/research/R13-dispatch-fairness-freedom.md`. The backend detail is in `BACKEND.md`, under "Dispatch chain".

Craves runs its own riders to deliver its chefs' food well, not to squeeze riders. What it needs is simple: each order reaches a rider who wants it, and riders trust the system enough to stay. Most platforms get there with pressure: acceptance rates, tiers, streaks and hidden scores. Craves gets there with rules a rider can read on one screen. Every promise below is backed by code and a test.

## 1. What every rider can count on

| Promise | Where the code keeps it | Why |
|---|---|---|
| **Saying no is free.** Declining or missing an offer is never counted. There is no acceptance rate, no cooldown and no lost place in line. | `POST /offers/{id}/decline` changes only that offer. Dispatch reads no offer history (`FleetDispatcher.nearbyRiders`, `fair`). | Telangana Act 21 of 2026 s.13(3)(b) [1]; Seattle [11]; *Uber v Aslam* [10] |
| **Only three things decide who hears first:** how near you are to the kitchen, pay per online hour today, and minutes waited. Nothing else counts: no ratings, no acceptance rate, no history before today, no hidden score. "Near" is the straight line, the road, or, where the rules say so, the travel-time model's predicted minutes, which come from where you are and the time, never from who you are (§2). | `FleetDispatcher.ranked`, `byEta`, `fair`, `standings`; the model's inputs (`EtaModel.FEATURES`) | Bologna v Deliveroo [5]; Garante v Foodinho [6][7]; EU Platform Work Directive Art 7 [2] |
| **Every offer says why it came to you.** | `trip_offer.reason`, the line on the offer card (`whyOffer`), and ops's "Why this rider" column | EU PWD Arts 9 and 11 [2]; CJEU C-203/22 [9]; Amsterdam v Uber and Ola [8] |
| **The rules are in the app, in your language, and change only with 14 days' notice.** | Terms → "How you get orders" (`offerRulesLines`); refused otherwise (`RULES_NEED_NOTICE` and the table's trigger, which since V192 covers every rules column, §7); upcoming rules shown in advance (`upcoming.offerRules`) | Telangana s.12, s.13(2) [1] |
| **You choose when and how far you work.** Go online or offline any time. Take a 5 to 60 minute break without going offline. Set the farthest ride to a kitchen and to a customer you'll take. Head home and hear only of orders on your way. None of it counts against you. | `/shift/pause`, `/shift/resume`, `/preferences`, `/home-spot` and `/shift/heading-home`, behind the switch `CRAVES_FLEET_RIDER_CHOICES_ENABLED` | Telangana s.13(3)(b) [1]; NDMA heat advisory [32] |
| **No speed pressure.** No countdown on a trip except the kitchen's free wait, no lateness penalty, and no delivery promise to customers that you pay for. | Rider screens (WORKPLAN rule 8) | EU PWD Art 12 [2]; India's Labour Ministry against 10-minute delivery [33] |
| **You see your pay per online hour**, and the fleet's middle figure once five or more riders work that day. | Home (`todayPerHourPaise`, `fleetPerHourPaise`) | Fairwork's fair-pay principle [30] |
| **Your data is yours:** a full copy from the app, any time. | `GET /my-data` | DPDP Act 2023 s.11 [4]; Amsterdam v Ola [8] |
| **A person decides any pause or end of your account,** with written reasons, notice, and a chance to answer. | Due process (`BACKEND.md`, "Due process") | Telangana s.14 [1]; EU PWD Art 10(5) [2] |

Changing any of these changes riders' terms. That needs the lawyer, and 14 days' notice in the app.

## 2. How an order is offered

The rules are built in (since 1 Nov 2026 there are no settings to choose; the values are the owner's rule of 11 Nov 2026): every order goes to Craves riders first, one rider at a time, 20 s to accept, the same riders again once all nearby have been asked, fair turns within 1.5 km, within 5 km, and Borzo only after 5 minutes with riders (`FleetPolicyStore.BUILT_IN_VALUES`, `DispatchRules.BUILT_IN`; "No limit on rounds" below). The console's Dispatch page only switches the mode (off, shadow, live) and records each version, because riders' terms change only with notice (§7). Rain mode changes some of them while it is on ("Rain mode" below).

### Who can hear of an order

A rider hears of an order only if all of these hold:

- They are ACTIVE, on an open shift, and not on a break.
- They are free: no trip in progress and no open offer.
- The server has heard from them: the phone called in the last 45 s, with a real (not mock) fix under 3 minutes old, and it can ring.
- They are inside the policy radius of the kitchen (5 km to start).
- They are in the pilot zone, only while test mode is on (`CRAVES_FLEET_TEST_MODE`). Production runs with it off, so every eligible rider hears of every kitchen's orders.
- With rider choices on: the ride to the kitchen and the drop are within the rider's own limits. The kitchen ride is measured as the offer shows it, straight line × detour.

**A fresher, more accurate fix (built, switched off: `CRAVES_FLEET_GPS_RULE`).** A fix up to 3 minutes old can place a rider a kilometre from where they are, and how accurate the fix is plays no part today. With the switch on `enforce`, the third line above also asks for a fix under 60 s old and accurate to 250 m; the call in the last 45 s, the real fix and the phone that can ring stay as they are. It is a setting, not a policy column, like the 45 s and the 3 minutes it tightens (constants in `FleetDispatcher`), so the notice trigger (§7) can't check it: the person switching it on does.

- **`shadow` first.** Nobody's offers change. Each look that would leave a rider out logs `FLEET_GPS_RULE` with counts only (old fix, inaccurate fix, both). A phone standing still can call every 10 s and send no new fix, so the count of old fixes is the thing to read before enforcing.
- **The order still waits.** Under the built-in rule an order whose only nearby riders have an old or inaccurate fix keeps its 5 minutes with riders and is offered at the first look after a fresh, accurate one. (A policy with a fixed number of rounds, not in use, would send it on at once, as it does today when nobody is eligible.)
- **`enforce` is not a penalty.** A rider left out gets no offer row: it is not a decline or an ask, nothing is recorded against them, their earnings per hour and time free (fair turns) are untouched, and they hear of orders again with their next fresh, accurate fix. No count is kept per rider.
- **Notice.** `enforce` changes who can hear of an order. Until riders are live it may start at once (the owner's decision). From go-live it needs 14 days' notice, with the rule worded in the app under Terms → "How you get orders": a location under 1 minute old, accurate to 250 m (Telangana s.13(2) [1]). The app doesn't show this rule or tell a rider left out why (not built).

**Finding riders by index (built, switched off: `CRAVES_FLEET_POSTGIS_CANDIDATES`).** A change to how the database finds the riders above, not to who they are: with the switch `on`, the look also asks PostGIS for positions near the kitchen, so an index answers it. The same riders hear, in the same order; `shadow` runs both and logs counts to prove it. It is not a rule under the notice gate, because no rider's offers change. It needs PostGIS allow-listed on the production database server first (an owner step; `BACKEND.md`, flags table); without it the switch runs as off.

### In what order

- **Nearest first** (fair band 0): by straight-line distance to the kitchen. With `CRAVES_FLEET_ROAD_RANKING_ENABLED`, the 5 nearest are re-ranked by road distance.
- **Soonest at the kitchen** (Phase 5, where the dispatch policy ranks by travel time and a live model may): the 50 nearest by straight line are re-ranked by predicted minutes to the kitchen. This replaces road ranking while it applies.
- **Fair turns** (fair band above 0): see §3.

### The travel-time model

Phase 5, switched off (`CRAVES_FLEET_ETA_MODE`, default `off`). The model, its training and retraining are in `ml/fleet-eta`.

**Why.** A straight line can't see Hyderabad's roads. A rider 400 m away across a lake, a railway line or a flyover can be 10 minutes from the kitchen, while a rider 1.5 km away on the same road is 4 minutes away. Road distance fixes the distance, but not the time: the same 3 km takes longer at 8 pm than at 3 pm. The large platforms rank riders by travel time predicted from their own trips: DoorDash [19], Uber Eats [25], and Swiggy, which scores every order and rider pair in an area with machine-learned models [35].

**What it predicts.** The minutes one leg of a trip takes: rider to kitchen, or kitchen to customer.
- **The method.** Gradient-boosted trees (scikit-learn), trained on the median, so a puncture or a wrong address doesn't pull every estimate up.
- **The inputs.** The straight-line distance, both ends' coordinates, the direction, the IST hour and weekday, and the leg.
- **What it learns from.** Craves's own delivered trips.

**It never uses who the rider is.** No rider id, rating, decline, acceptance or history goes in. It predicts roads, not people: two riders at the same spot at the same moment get the same minutes. §1 still holds.

**Live** (`CRAVES_FLEET_ETA_MODE=live`, with the version in `CRAVES_FLEET_ETA_MODEL_VERSION`):
- **The offer card** shows the model's minutes for both legs, plus 5 at the kitchen and the door ("About 19 min in total"). The chef's "rider arrives at" uses the ride to the kitchen. This changes no rule: who hears first stays as the rules say.
- **Who hears first** changes only by a rule riders are told of: the dispatch policy's "rank by travel time" (`rank_by_travel_time`), set in the console and given 14 days' notice like every offer rule. Then the 50 free riders nearest by straight line are ranked by predicted minutes to the kitchen; any others follow, nearest first. Fair turns still apply, with the band counted in minutes: each km of band is 3 minutes, as at 20 km/h. The offer's reason says "soonest", not "nearest" (`SOONEST`).
- **Only a version that ranks well may rank.** Getting the minutes right on average is not enough: a version decides who hears first only if, on trips it never saw, it put two riders heading to the same kitchen in the right order at least as often as the straight line did (`rankingVerdict` = `better`). Otherwise riders are ranked by distance, and if the policy asks for travel time, ops get `CRAVES_ALERT alert=FLEET_ETA_NOT_RANKING`: riders were told "soonest" and get "nearest".
- **The fleet engine** ranks with the same version: integration-service publishes it to Redis and only then names it in requests.
- **When the search starts** can also follow a version whose ranking passed, once `CRAVES_DELIVERY_FOOD_TIMED_DISPATCH_ENABLED` is on: offers timed to the food (§9).

**Safeguards.**
- **Production never runs Python.** The model is exported as plain decision trees, and Java evaluates them exactly as scikit-learn does. Both services are tested against scikit-learn's own predictions, to the bit.
- **A version must beat today's rule** (the offer's own distances at 20 km/h) on trips it never trained on: the newest fifth of trips, and a fifth of the riders held out entirely, so it must also work for riders it has never seen. Legs are weighted so a few busy riders can't make the model theirs. Otherwise `python -m fleet_eta train` writes no model, and `sql` won't publish one.
- **Bounded and fail-safe.** The minutes shown and ranked by stay between 60 km/h on the straight line and 120 minutes. A version that is missing or can't be read raises `CRAVES_ALERT alert=FLEET_ETA_MODEL_MISSING` or `FLEET_ETA_MODEL_REFUSED`, and dispatch keeps today's rule.
- **Shadow first.** `CRAVES_FLEET_ETA_MODE=shadow` logs, for every order, the riders today's rule asks first and the ones the model would ask first (`FLEET_ETA_SHADOW … same=`). It changes nothing.
- **Rollback.** Set the mode to `off`, or the version to the previous one.

**Before going live:**
- at least 500 delivered legs (a few weeks of pilot trips);
- a week in shadow.

**Before ranking by it:** a version whose ranking passed, the rider app release that words the rule, and 14 days' notice to riders through the dispatch policy, as for fair turns, because it changes who hears first (Telangana s.13(2) [1]).

After that, a person retrains it about monthly (`ml/fleet-eta/README.md`).

### How many riders at once, and for how long

| Setting (console label) | Allowed | Default | What it does |
|---|---|---|---|
| Riders who see an order at once | 1 to 3 | 3 | When more than one rider sees it, the first to accept gets it. |
| Time a rider has to accept | 20 to 60 s | 40 s | How long each rider has to decide. |
| Rounds of offers | 0 to 5 | 1 | If everyone asked passes or lets the time run out, the next riders not yet asked hear of it, while the stage lasts. Nobody is asked twice about one order. 0 means no limit: "No limit on rounds" below. |
| Time Craves riders get before Borzo | 45 to 300 s | 60 s | Rounds × time to accept must fit inside it. After it, the order goes to Borzo, then Pidge, then the ops queue, as before. |
| Fair band, km | 0 to 5 | 0 | 0 means nearest first. Above 0 means fair turns among riders within that distance of the nearest. |

A new round starts soon after the last one is decided. While a policy runs rounds, the delivery command checks every 5 s (every 10 s otherwise).
- **A decline starts the next round at once.** Once the decline is saved, the order's command is woken (`DeliveryCommandWake`), and the next rider's phone rings within about a second.
- **An offer that runs out** is noticed at the next check, so up to 5 s later. With `CRAVES_FLEET_OFFER_EXPIRY_WAKE_ENABLED` (built, switched off) the command also looks as the offer runs out, and the next rider hears then. It changes when the server looks, not a rule: who hears, in what order and for how long stay the same, and so do the 5 s before the same rider is asked again ("No limit on rounds" below). So it needs no notice. To undo, set it to false.
- **A round always gets its full time.** It goes out only if the stage still has the full time to decide left. If not, the order moves on to Borzo at once, so no rider's time is cut short.
- **A round is never withdrawn by mistake.** The stage closes only under a lock on its row, the same lock a round is sent under. So a round another worker has just sent never disappears from a rider's phone while it rings.
- **If the rider chosen first becomes busy** a moment before their offer goes out, the stage stays open, and the next check offers the order to the riders free then.
- **The cost guard** works per rider, as before: a rider is skipped if their pay plus the overhead would cost more than the next courier plus the premium.

### No limit on rounds

With rounds set to 0, the order stays with Craves riders for the whole time they get before Borzo (`DispatchPolicy.wholeStage`, `FleetDispatcher.nextRound`):

- **Riders are asked in turn, and then again.** Once every rider in range has been asked, the same riders are asked again. Among the riders who may be asked, those asked the fewest times about this order hear first, so they take turns. A decline and an offer that ran out count the same, and neither changes anything for another order (§1).
- **Orders take turns with a rider, too.** A rider is asked about the same order again only 5 s (one check) after their time to accept has passed since that offer went out, whether they declined or let it run out. In those 5 s another order waiting for riders asks them. Without the gap, the order whose offer just ran out would ask the same rider again before any other order looked, and with more orders than riders the rest would never be offered to anyone. So with one order and one rider nearby, the rider hears of it every 25 s: 20 s to decide, then 5 s of quiet.
- **With nobody to ask, the order waits for a rider.** One who comes online, or becomes free, hears of it at the next check (every 5 s). The one exception is built and switched off: "No rider in range" below.
- **Only the end of that time sends the order on** to Borzo, then Pidge, then the ops queue. An offer still goes out only with its full time left, so in the last seconds nobody is asked.
- **No cost guard.** No courier is asked for a quote, and every rider in range may hear of the order.
- **Unchanged:** declining is free (§1); the emergency stop sends an order waiting for riders on to Borzo at its next check (with the policy cache on, `CRAVES_FLEET_DISPATCH_POLICY_CACHE_SECONDS`, up to 5 s after that); and an order riders can't take at all still goes to Borzo at once (no coordinates, an unknown chef, no rate card in force, severe rain).

### No rider in range

Built, switched off (`CRAVES_FLEET_NO_SUPPLY_FAST_PATH_ENABLED`, default false; research R22 item 7). While it is off, nothing here happens: every order waits its whole 300 s.

**Why.** With no rider in range the order still waits the 5 minutes, so Borzo's search starts 5 minutes late and the food waits, though nobody was ever going to be asked.

**What it does.** With no limit on rounds, an order goes on to Borzo (then Pidge, then the ops queue) before its 300 s are up only when all of these hold at one look, read from Postgres under the lock on the order's stage row (never from the fleet engine or a cache):

- The stage is open, before its deadline, and at least the settle time old (`CRAVES_FLEET_NO_SUPPLY_SETTLE_SECONDS`, default 3; 0 = none). The opening look came before, and found nobody to ask.
- **Nobody was ever asked about this order.** An order with even one offer, whatever its rider did, keeps its whole 300 s: "all declined" is never no supply.
- **No rider is in range.** A rider is in range if they are ACTIVE, on an open shift, their phone called in the last 3 minutes (a shift whose phone has not called yet counts from its start), and their last known position is within the policy radius of the kitchen (5 km), or they have no position yet. In test mode, only pilot riders count, as for offers.

"In range" is wider than "can hear of an order" (above) on purpose. A rider on a break, on a trip, deciding on another order, last heard from over 45 s ago, with an old or mock fix, with a phone that can't ring, heading home, or with their own distance limits still counts, because they could be free a moment later. While one such rider is in range, the order keeps its 300 s and is offered exactly as before.

**What stays the same.** Who is asked, in what order, and for how long. The look first offers the order to any rider who can hear of it, and only then checks whether anyone is in range. A rider who comes online during the settle time is asked. No offer history, acceptance rate or score is read; the check counts riders, it never ranks them.

**What changes for riders.** Closing is one-way. A rider who comes online, or rides into range, after the stage closed does not hear of that order; without the fast path they would have, for up to 5 minutes. A rider outside the radius whose trip will end inside it, and one whose phone has been silent for over 3 minutes, are not in range.

**How to see it.** The stage's outcome is `NO_SUPPLY` (`fleet_stage_outcomes` in `PILOT-HEALTH.md` counts it per day) and the log line is `FLEET_STAGE_CLOSED trip=… outcome=NO_SUPPLY next=BORZO`. If the check itself fails, the order waits as before and logs `FLEET_NO_SUPPLY_CHECK_FAILED`.

**Is it a rule under the notice gate?** It is a service switch, not a `dispatch_policy` column, so the table's trigger (§7) does not see it. It changes none of the offer rules the trigger guards: no rider who could be asked loses an offer or any of their time. But riders are told "Borzo only after 5 minutes with riders", and with this on, an order nobody is in range for goes sooner. So:
- **While no real riders are live** (the owner's decision), it may be switched on without notice.
- **Once riders are live,** switch it on only after the owner has decided the wording and the notice, which is still open, with the rider app's "How you get orders" text changed to match. Until the owner or the lawyer says otherwise, treat it as a change to how orders are offered: 14 days' notice (Telangana s.13(2) [1]).

**Switching it off:** set it to false. Orders already sent on stay with the courier; every other order waits its whole 300 s again.

### Timers

**Built, switched off: `CRAVES_FLEET_TIMERS`.** Today the next rider hears of an order when the order's whole delivery command is delivered again, every 5 s. With timers on, each look sends one small message for the moment its next check is due, and that message starts the look. A rider who finishes a trip or ends a break also starts it, at once, for the orders waiting near them, and the order nearest its deadline looks first.

- **The rules do not change.** The look is the same one: who can hear, in what order, one rider at a time, 20 s to accept, 300 s in all, the gap before a rider is asked about the same order again. A free rider is offered nothing directly; each waiting order ranks its own riders, so the rider hears only of an order that would have asked them at its next check anyway. Riders need no notice.
- **It never ends a search.** At the deadline the look hands the order back to its delivery command, which sends it on to Borzo exactly as today.
- **Two looks at once ask one rider.** Tested 1,000 times in a row on PostgreSQL.
- **If a timer is lost,** the stage sweeper (`CRAVES_FLEET_STAGE_SWEEPER`) looks within its margin, and the delivery command still comes back by itself.
- **Order of switching on:** create the queue (an owner step: `infra/fleet-timers/README.md`); `CRAVES_FLEET_STAGE_SWEEPER=on`; a week of `CRAVES_FLEET_TIMERS=shadow`, reading `FLEET_TIMER mode=shadow ... lateMs= due=` beside the command's own looks; then `on`; and only after that `CRAVES_FLEET_STAGE_LEAVES_COMMAND_ENABLED`, which makes the command come back every 30 s and at the deadline, not every 5 s.
- **Not done yet:** a rider who has just come online is found at the order's next check, as today (their first position arrives after the shift starts). At 300 orders due in the same instant (16 looks at once, as four replicas), the 99th-percentile time from due to the first ring measured 1.6 to 2.1 s on a 4-core test machine once warm, and 1.8 to 2.9 s on the first, cold run, against R22's 2 s target; the test asserts only that the better of two warm runs is under the 5 s check. The bounding-box candidate query takes most of it (PostGIS candidates are planned to replace it).

### Search rings

Built, not in use (research R22 item 3-3). **No policy version has rings, so nothing here happens:** every order searches the whole policy radius from its first look, as the rule above says. This section describes what a later policy version could switch on. It does not change the owner's rule of 11 Nov 2026.

**Why.** Today the first rider asked can be anywhere in the 5 km. A rider 4 km away rides 15 minutes to the kitchen while one 1 km away was about to come free. Asking nearer riders first shortens the ride to the kitchen (R20's food rings run 2.1 → 5.5 km).

**What it does.** A policy version may carry two rings (`dispatch_policy.ring_1_m`, `ring_1_seconds`, `ring_2_m`, `ring_2_seconds`; V198; all 0 = no rings). With rings:

- For the first `ring_1_seconds` of the order's time with Craves riders, only riders within `ring_1_m` of the kitchen can hear of it.
- Then, until `ring_2_seconds`, riders within `ring_2_m`.
- Then every rider in the policy radius, as today. No ring reaches beyond the policy radius.
- **A ring nobody free is in is passed over at once.** If no rider who could hear of the order is inside the ring at that look, the next ring is used straight away, so an order never waits for a ring that is empty.

- **A decline never widens a ring.** A rider just asked still counts as in their ring. While they may not be asked again yet (the offer's time and one look more, as today), the order waits with its stage open; it is not offered farther out and is not sent to a courier. Then they are asked again. Riders farther out hear when the ring's time comes: the look before it sets the next look at that moment.
- **Which rings are in force** is decided in one place (`SearchRings.first`, `second`), for dispatch and for the line riders read: a ring needs a size and a time above 0, and the second must be wider and later than the first when there is one. A ring that is not in force does nothing and is not told. A ring as wide as the policy radius or wider narrows nothing, though the line would still name it: don't publish one.

The values for the first version with rings, **approved by the owner on 19 Nov 2026: 2 km until 100 s, 3.5 km until 200 s, then 5 km,** with an empty ring passed over at once (as above). The sizes are R22's; the times are a third of the 300 s each, five offers a ring. No policy version carries them yet.

**An example.** Rings as proposed, one rider at a time. Free riders: Asha 0.5 km from the kitchen, Bala 1.1 km, Chitra 3 km, Dev 4.4 km.

- 0 to 100 s: Asha and Bala. Asha, then Bala, then Asha again.
- 100 to 200 s: Chitra joins. She has not been asked yet, so she hears first; then Bala and Asha in turn.
- 200 to 300 s: Dev joins and hears first; then the others again.
- Had only Dev been on shift, he would have been asked in the first look.

**What stays the same.** One rider at a time, 20 s each, the 300 s with Craves riders, then Borzo. Inside the ring, the order is the one above: nearest first or fair turns, and riders asked the fewest times first, so the same riders are asked again. Riders already asked stay in when the ring widens. A rider's own distance limits, the GPS rule and every other condition of "Who can hear of an order" apply as they do today; a rider they leave out is not counted as being in a ring. Declining is free and changes nothing. The time decides when a ring widens, and where free riders are now decides whether a ring is empty. No acceptance rate, score, decline count or other history of a rider is read, and nothing is recorded for a rider who is outside the ring.

**What does not use rings.** Whether any rider is in range ("No rider in range" above), the fleet's quote to routing, ops' count of riders near a kitchen and food timing all keep the whole policy radius. So an empty first ring never sends an order to a courier while a rider is anywhere in the radius. The fleet engine (Phase 5) knows no rings: under a policy with rings it neither ranks riders nor is compared.

**What changes for riders.** A rider farther from the kitchen can wait up to `ring_2_seconds` for an order they would hear of at once today, while nearer riders are asked. Riders nearer the kitchen hear of more orders, with shorter rides.

**It is a rule, under the notice gate.** The four columns are rules columns: the table's trigger (§7, V192) and `FleetPolicyStore` refuse a version that changes them with less than 14 days' notice once a rate card is published. The console does not set them: every version it saves, the emergency stop included, keeps the rings riders are shown. Switching on is a new policy version with ring values (as V184 added its rule lines), and:

- **While no real riders are live** (the owner's decision), it may start without the 14 days. The trigger allows that only before a rate card is published.
- **Once riders are live:** first the owner's wording in the rider app under Terms → "How you get orders", in every language the app has, then 14 days' notice through the policy version. The owner approved the server's English line on 19 Nov 2026 (`FleetRiderService.ringsLine`; with the values above it reads: "Riders nearer the kitchen are asked first: for the first 100 seconds only riders within 2 km, then until 200 seconds only riders within 3.5 km, then every rider in range. If no free rider is that near, riders farther away are asked at once."). The rider API and the app do not carry rings yet.

**Before switching on,** run the replay on recorded orders with and without rings (`REPLAY.md`): the mean pickup distance should fall and the food's wait should not rise. The replay does not model rings yet.

**How to see it.** `FLEET_SEARCH_RING chefSubOrderId=… round=… stageAgeSeconds=… ringM=… radiusM=… inRing=… beyond=…`, one line for each look a ring narrowed (counts only, no rider ids).

**Switching it off:** a policy version with all four values 0 (a rule change again: 14 days' notice once riders are live), or the emergency stop, which stops dispatch as a whole.

### Rain mode

Built switched off (research R16, item 19; due before the June 2027 monsoon). In heavy rain, rides take longer, riders need longer to see and answer an offer, and couriers slow down too. Zomato and Swiggy charge customers a rain fee that funds rider pay.

**While it is on** (`FleetRain`):
- **Time to accept** is at least 45 s, and a policy with rounds runs **at most 2**. With no limit on rounds (the built-in rule) riders are still asked again until their 300 s are up (`FleetRain.inRain`, applied in `FleetPolicyStore.currentDispatchPolicy`).
- **The search starts 5 minutes earlier**: 15 minutes before the food is due instead of 10 (`DeliveryCommandScheduler`), for Borzo and Pidge too.
- **Each offer adds the rain top-up** of the rate card in force, as a line of its own ("₹20 rain top-up"), inside the locked total. The trip pays it with full pay (delivered, customer unreachable, failed after pickup), never on a cancellation before pickup. A card without one (0, the default) adds no line.
- **Severe**: all of that, and new orders skip riders and go straight to Borzo or Pidge. Orders riders are deciding on, or carrying, carry on.
- **Unchanged**: who hears first, fair turns, the radius and the cost guard. Craves never stacks orders from two kitchens, so there is no stacking to switch off.

Riders' Terms keep showing the usual rules. The top-up is part of their pay, so it comes on a rate card (`rain_top_up_paise`; the console's New draft asks for it, ₹0 to ₹100), and Terms show it as its own line.

**Switching it.**
- **Ops**: console → Rider pilot setup → Rain mode: off, on or severe (`PUT /admin/fleet/rain-mode`). Each change is audited (`RAIN_MODE_SET`) and logged (`FLEET_RAIN_MODE level=… by=…`). The server that takes it uses it at once; the others read it within 30 s (each reads it at most every 30 s, not once per rider). Offers already ringing keep their time.
- **Automatic** (`CRAVES_FLEET_RAIN_AUTO`, off by default): while the switch is off, rain mode comes on by itself when at least 10 rides from the kitchen to the door, by at least 5 riders, ended in the last 30 minutes and the middle one took 1.3 times the travel-time model's prediction, and goes off when they no longer do. The middle ride, not the average, so one rider's long stop can't switch it on; 5 riders, because the times are riders' taps. It needs the model live (`CRAVES_FLEET_ETA_MODE=live`), whose minutes are the yardstick, and it never chooses severe. Logged as `FLEET_RAIN_MODE level=on by=auto`. To stop it, set the variable to false.
- **A weather feed**: no vendor is chosen yet (the owner's decision). One would write the same switch (`fleet_schema.rain_mode`); nothing else needs to change.

**Notice first.** Rain mode changes how orders are offered, so riders must have been told 14 days before its first use, automatic or not (Telangana s.13(2) [1]). Serve the notice with the rate card that adds the top-up: its summary of changes says what rain mode does, and riders read it under Terms from the day it is published. The server can't know when riders were told; the console asks before every switch on.

### A phone that doesn't ring

Built, switched off (`CRAVES_FLEET_UNHEARD_NEXT_RIDER_SECONDS`: 0, the default, is off; 15 when on; research R16 item 16).

**Why.** With one rider at a time, an offer to a phone that never rings holds the order for the whole time to accept (30 s) before the next rider hears of it.

**How it works.**
- **The phone says when it rang.** On app 1.1.0 or later, the phone reports each offer's ring with its next `/locations` call (`trip_offer.rang_at`), at most one idle poll later (`CRAVES_FLEET_IDLE_POLL_SECONDS`, 10 s). So after 15 s, a phone that rang has almost always said so. Keep the setting above the idle poll.
- **An offer still unheard after 15 s no longer holds up the order.** The next rider not yet asked hears of it too, by the same rules: nearest first or fair turns, the cost guard, a round only with its full time to accept left in the stage, and never more rounds than the policy's.
- **The unheard offer stays open** until its time runs out. If that phone rings late, its rider can still accept. The first rider to accept gets the order; the other is told "Another rider took this order."
- **An offer that rang holds up the next round as before:** its rider is deciding.
- **No waiting for the next check.** The delivery command looks again as each offer turns unheard, not up to 5 s later. Each round sent this way logs `FLEET_UNHEARD_NEXT trip=… offer=…`, naming the unheard offers.
- **With one round** (or the switch at 0) nothing changes.

**The trade-off.** Two riders can now hold offers for one order, so the second may lose it to the first, even though the policy says one rider at a time. That changes who hears of an order: it is a change to riders' terms.

**Before switching it on**, all three must hold:
- **The data says riders aren't hearing offers.** `offer_outcomes` shows over 20% of offers expiring unanswered for two weeks, and `offer_to_ring` and `first_channel` show phones that never rang, rather than riders letting offers run out. Check the phones first (§7).
- **Every rider is on app 1.1.0 or later.** Set `CRAVES_FLEET_MIN_APP_VERSION` to 1.1.0. Older apps send no ring receipts, so every offer to them would count as unheard.
- **Riders have had 14 days' notice** (Telangana s.13(2) [1]), with the wording in the app.

**Switching it off:** set it to 0. The next revision dispatches as before.

### What the offer card tells the rider

| When | The offer card says |
|---|---|
| Nearest, offered alone | "You're the nearest free rider." |
| Nearest, offered with others | "You're one of the 3 nearest free riders. The first to accept gets it." |
| A later round | "You're the next nearest free rider." (with others: "one of the next 3 nearest …") |
| A fair turn | "Fair turns: free riders near the kitchen who have earned less per online hour today hear first. It's your turn." |
| Ranked by travel time (Phase 5, by the policy's rule) | "Of the free riders, you can reach the kitchen soonest." (with others: "one of the 3 free riders who can reach the kitchen soonest …"; a later round: "next soonest") |

- The count is only the riders actually asked together, never more. The line never says what other riders did. An app that doesn't recognise a rule shows no line.
- Each offer stores why it was made (`trip_offer.reason`): the rule, the rider's place, how many riders were ranked, and the round. For a fair turn it also stores the band (in minutes too, when riders were ranked by travel time), the riders in it, the rider's pay per online hour and their minutes free.
- Ops sees the reason for each offer on the rider's page. The rider sees it in their copy of their data (§6).

## 3. Fair turns

**Why.** Nearest-first piles work onto a few riders. In Swiggy-derived data, the top 10% of riders took half of all pay [12]. Among riders close to the nearest one, who gets the order barely matters to the customer, but it matters a great deal to the riders.

**The rule.**

1. **The band.** Riders within the fair band of the nearest rider, measured the same way riders are ranked. Riders outside the band come after, nearest first. With road ranking on, only the 5 riders ranked by road can be in a band.
2. **First in the band:** the rider with the least pay per online hour today. Pay is compared in ₹10 steps, so a few rupees don't decide.
3. **A tie:** the rider who has waited longest for an order. Their wait counts from the latest of three times: their shift's start, their last trip's end, or the end of their last break. Passing on an offer does not reset it.
4. **Each round** draws the band again, around the nearest rider not yet asked.

**Pay per online hour today** is net pay credited today, divided by available online time today.
- **Today** is the IST day. Trip pay counts when it was finalised; slot top-ups count at the slot's end.
- **Available online time** is shift time within today, less breaks. At least 30 minutes is counted.
- So a rider who just came online with nothing earned sits at ₹0 with the others, and the one who has waited longest goes first.

Early in the day everyone is at ₹0, so fair turns work like the queue at an auto stand: whoever has waited longest goes first. As the day goes on, the line leans toward whoever has earned least for their time.

**An example.** A Madhapur kitchen, fair band 1.5 km, one rider at a time:

| Rider | To the kitchen | Earned today | Online | Per hour | Waiting |
|---|---|---|---|---|---|
| Ravi | 0.4 km | ₹300 | 2 h | ₹150 | 5 min |
| Salma | 0.9 km | ₹120 | 2 h | ₹60 | 20 min |
| Arjun | 1.6 km | ₹40 | 1 h | ₹40 | 35 min |
| Kiran | 2.3 km | ₹0 | 1 h | ₹0 | 50 min |

- **Round 1.** The band runs to 0.4 + 1.5 = 1.9 km, so it holds Ravi, Salma and Arjun. Arjun hears first (₹40 an hour). Nearest first would have chosen Ravi.
- **Round 2,** if Arjun passes. The band is redrawn around Ravi, the nearest rider not yet asked, so it holds Ravi and Salma. Salma hears.
- **Kiran** is outside the band for this kitchen. His turn comes with orders nearer to him. The band keeps pickup rides short and the customer's food warm.

**What it costs, and who pays.**
- **Riders' distance.** A farther rider rides further to the kitchen. The seeded card paid ₹9 a km for that beyond the first kilometre; since V213 the ride is in the ₹40 base pay, so Craves pays no more for it and the rider earns no more.
- **The research figures** (re-runs of the published methods):
  - fairness cost riders 24–35% more distance [15] and 29–41% more working time [14];
  - customers waited about 1% longer [12].
- **Never run fair turns without a band.** Worst-off-first with no band costs 190% more pickup distance [16].
- **Craves's own figure.** Measure the cost with `offer_rules` (§8), and with the replay before switching it on (§7).

**A known trade-off.**
- **A rider who passes keeps their place.** The law forbids a cooldown, so a rider who keeps passing stays first in line. Each pass costs that order one round, and then the next rider hears.
- **The risk is cherry-picking.** A strict queue with free declines invites it [17].
- **How to watch it.** Look for later rounds in `offer_rules`. Never act on one rider's passes.

## 4. What riders choose

Behind `CRAVES_FLEET_RIDER_CHOICES_ENABLED` (off). `GET /me` reports it as `features.riderChoices`, and the app hides both choices until it is on. Turn it on only after the gateway re-run that adds the new routes (`GO-LIVE.md` §8). If the switch is turned off later, riders' saved limits are kept but ignored.

**A break while online** (Home → "Take a break"; not in rider app 1.4.4, which only shows and ends a break an older app started).
- **Length.** The app offers 10, 20 or 30 minutes; the server accepts 5 to 60.
- **During it.** No offers arrive. The rider stays online and can come back any time with "I'm back", which always works, even after the switch goes off. A new break replaces the one running.
- **Pay.** A break is not online time. It doesn't count toward a booked slot's guaranteed minimum, and it doesn't lower pay per online hour.
- **An offer still ringing** when the break starts goes to the next rider at once, at no cost to this one.
- **Fair turns.** Waiting counts again from the break's end.

**Farthest pickup and drop** (Profile → "Orders you hear of"; not in rider app 1.4.4).
- **To the kitchen:** any distance, or at most 1, 2, 3 or 5 km.
- **Kitchen to customer:** any distance, or at most 3, 5, 8 or 12 km.
- **Limits.** The server accepts 0.5 to 10 km and 1 to 20 km. The kitchen distance is measured as offers show it.
- **Effect.** Dispatch leaves the rider out of any order beyond either limit, so fewer orders may reach them. The choice never counts against them.

**Heading home** (Phase 5; Home → "Head home"; not offered from rider app 1.4.3, and 1.4.4 has no home spot either: it only shows and stops one already running).
- **The home spot.** The rider saves it in Profile, standing at home ("I'm home: save this spot"). The phone rounds it to 2 decimal places (an area about 1 km across) and the server keeps no more, so it is never an address. Only the rider sees it, in the app and in their data copy; ops's copy says only that one is kept. It can be deleted any time, even with the switch off, and is forgotten 90 days after it was last saved or used.
- **For an hour** the rider hears only of orders whose drop leaves them at least 500 m nearer home, and whose ride (to the kitchen, to the customer, then home) adds at most 2 km, or a quarter of the way home if that is more, to riding straight home. Distances are straight lines. All the other rules still apply.
- **It ends** after the hour, when the rider stops it ("Stop heading home" always works), when they go offline, or when a real fix comes within 1 km of the home spot. Turning it on again starts a new hour. There is no daily limit.
- **The offer card** adds "On your way home: the drop leaves you 3.2 km nearer home."
- **Fair turns are unchanged:** heading home only narrows which orders reach the rider. Like the other choices, it never counts against them.
- **Where the numbers come from:** Uber's destination filter uses the same added-distance test, and Namma Yatri a 2 km corridor (research R14).

## 5. Pay per online hour

- **The rider's own figure.** Once a rider has been online for 30 minutes today, Home shows "₹X an hour online today".
- **The fleet's middle figure.** Once five or more riders have been online for 30 minutes today, Home adds the median: "Half of today's riders made ₹Y an hour or more."
- **Fewer than five riders: no fleet figure,** so nobody can work out another rider's pay. Each server caches the figure for 60 s.

**Online time** runs until the shift ends, or 3 minutes after the phone last called if it stopped calling (a phone that died mid-shift isn't counted as online), less breaks.

This is the figure fair turns compare. It is also what the Telangana union and Fairwork ask for: pay for all the time riders give, waiting included [30]. Ops sees the spread across riders in `earnings_per_online_hour`.

## 6. Your data

`GET /my-data` (Profile → Your data → "Share a copy of my data") returns one JSON document. It holds, newest first, at most 5,000 rows per list:
- **About you:** profile; documents (no files); phones; payout accounts (masked).
- **Your work:** shifts with phone health; breaks; offers with why each came, and the travel-time model's predicted minutes when it was live (Phase 5); trips (kitchen and drop areas only); trip steps (times only: a step's location at the drop would place the customer); slots.
- **Your money:** pay lines; holds; payouts; withdrawals; recoveries.
- **Your record:** status changes; support issues; SOS presses; terms and privacy notices accepted.
- **Ops's actions** on the account, including every download of this copy: what was done, by whom and when. Ops's notes are left out, as they can name other people.

**Left out:** photos (documents, selfies, delivery); on-trip GPS points, which are counted, not included, and kept 90 days; and customers' names, phone numbers and addresses. Support sends the photos and GPS points on request. A copy too big to share from the phone (over 400 KB) asks the rider to call support.

**For ops.** Ops downloads the same document for a rider who asks: "Download the rider's data (JSON)" on the rider's page, or `GET /admin/fleet/riders/{id}/data-export`.
- **Who can:** platform, operations and compliance admins.
- **Audit:** every download is recorded as `RIDER_DATA_EXPORTED`, and the rider sees it in their own copy.
- **Speed:** the DPDP Rules allow 90 days to answer [4]; the app answers at once.

## 7. Choosing the rules

### Built in (the owner's rule of 11 Nov 2026)

| Setting | Value | Why |
|---|---|---|
| Riders who see an order at once | 1 | **No race:** each rider decides alone, at their own pace. Three riders racing to tap is speed pressure, and the nearest usually wins [18]. DoorDash, Wolt, Gojek and Uber's normal requests go to one rider at a time [19][21][22][34]. |
| Time a rider has to accept | 20 s | **The owner's rule.** With one rider at a time, a short window moves the order on to the next rider sooner. Wolt gives 30–60 s and DoorDash 50 s [20][21]; V187 widened the declared range to 20–60 s. |
| Rounds of offers | No limit (0) | **The owner's rule.** The order stays with Craves riders, the same or other riders again, until their time is up (§2, "No limit on rounds"). |
| Time Craves riders get before Borzo | 300 s | **The owner's rule: Craves riders get every order for 5 minutes,** and only then Borzo, then Pidge, then the ops queue. With no rider online the order still waits the 5 minutes, so Borzo's search then starts 5 minutes after dispatch (3 minutes later than under the 120 s it replaces); the switch that ends that wait is built and off (§2, "No rider in range"). No cost guard: riders hear of every order, whatever a courier would charge. |
| Fair band | 1.5 km | **About 5 minutes' extra ride at most,** paid beyond the free kilometre. The research publishes no band size, so start here and tune with data. |

**In force since 11 Nov 2026, without the 14 days' notice.** Until then the values were those decided on 1 Nov 2026: 30 s to accept, up to 3 rounds, 120 s before Borzo, with the cost guard. The owner decided to start the new rule at once. V187 published the policy in force again with it, in the mode it had (the notice trigger was off for that one migration only), and the built-in values are the same, so the console's mode switch is not a change of rules. Every later change needs its notice again (§11, question 5).

**Setting them with no notice.** Until the first rate card is published, riders have no terms, so any rules may start at once. `GO-LIVE.md` §6 step 1 sets them in shadow first, then publishes the rate card. After that, every change to the rules, wider or narrower, needs a start 14 days away, and riders see the new rules under Terms in the meantime.

**Before choosing,** run the replay on the pilot area's recorded orders twice: once nearest first, once with these rules (`REPLAY.md`, "Comparing offer rules"). Compare the Gini and the spread of pay per hour against the mean pickup distance. If 1.5 km adds over 30% to the mean pickup, try 1 km.

**Changing them** is a code change (`FleetPolicyStore`), and once a rate card is published it needs 14 days' notice to riders. The emergency stop (off, now) always works and keeps the values riders are shown. Each server acts on it the next time it looks at an order; with `CRAVES_FLEET_DISPATCH_POLICY_CACHE_SECONDS` on (built, switched off), up to 5 s later, and a new version reaches the servers that much later too.

**A new rule gets the notice by default.** Since V192 the table's trigger compares a new version with the one riders are shown column for column. It leaves out only a named list: the version's name, status and dates, who published or withdrew it, the mode, the declared ranges and the six operations values (time to accept, the fleet stage, radius, the two cost-guard values, the Pidge stage). So a column added to `dispatch_policy` later needs 14 days' notice unless it is added to that list on purpose, in the trigger and in `FleetPolicyStoreDatabaseTest.NOT_RULES`. That test reads the columns from the database and fails for any rule the code does not carry (`DispatchRules`, `rules()`, `nextTermsChange()`).

### When to change them

| What you see | Query (`PILOT-HEALTH.md`) | Change |
|---|---|---|
| Under nearest first, the Gini of pay per online hour stays over 0.3 for a week, with 5 or more riders a day | `earnings_per_online_hour` | Fair turns at 1.5 km (14 days' notice). |
| Fair-turn pickups average over 30% longer than nearest-first ones for a week | `offer_rules` | Narrow the band (14 days' notice). |
| Over 20% of offers expire unanswered | `offer_outcomes` | Riders aren't hearing offers. Check `offer_to_ring` and the phones first. If it lasts two weeks and the offers never rang: the next rider after 15 s unheard (§2, "A phone that doesn't ring"; 14 days' notice). |
| Many orders accepted only in later rounds, or reaching Borzo | `offer_rules`, `fleet_stage_outcomes` | More riders in that area, or 2 riders at once (14 days' notice). |
| Many riders narrowing their distances | `rider_choices` | Offers ask too much: look at the radius and the pay per km. |
| Most kitchens over 10 minutes' wait for two weeks | `kitchen_wait` | Offers timed to the food (§9), once its other conditions hold. |
| Over 20% of rides to the kitchen are 1.5 times the straight line | `pickup_detour` | Road ranking, or ranking by travel time once a version's ranking passes (§2). Either needs 14 days' notice (WORKPLAN rule 9). |

- **Radius and time to accept** change at once, within their declared ranges, as do the other operations values on the trigger's list (above). That lets ops shrink the radius on a heat or rain day. Whether either should need notice is a question for the lawyer (§11).
- **Add riders only while pay holds up.** When Deliveroo Spain let riders log in freely, more riders came online, each got fewer orders, and pay fell [28]. Before adding pilot riders, read the fleet's middle pay per online hour in `earnings_per_online_hour`. If it is falling, keep a waitlist. This is a rule for ops, not code.

## 8. Measuring

Each week, open Rider pilot health in the console and read these alongside the existing health queries:

| Query | Shows | Look for |
|---|---|---|
| `earnings_per_online_hour` | Per day: riders online 30 minutes or more; the p10, p50 and p90 of pay per online hour; the Gini | A Gini over 0.3 for a week with 5 or more riders: try fair turns. With under 10 riders, read p10 and p90 instead: one rider moves the Gini a lot. A falling p50: stop adding riders. |
| `offer_rules` | Per day: rule, round, offers, accepted, mean pickup distance | Fair-turn pickups over 30% longer than nearest-first ones for a week: narrow the band. |
| `rider_choices` | Breaks (riders, count, minutes, longest) and riders with distance limits | Many riders setting limits: offers ask too much. |
| `kitchen_wait` | Per kitchen: trips, p50 and p90 minutes from arrival to pickup, and how often the food was ready first | A kitchen whose p50 is past the free minutes: ask the chef to tap ready when the food is packed. |
| `offer_outcomes` | Offers accepted, declined, expired, lost and withdrawn | Expired over 20%: riders aren't hearing offers. Watch the decline rate, but never use it to rank anyone. |

While the travel-time model is in shadow or live (§2), also check:
- **In shadow, or live without the ranking rule,** the `FLEET_ETA_SHADOW` log lines: how often the model would ask someone else first (`same=false`), and its predicted minutes.
- **Live,** `CRAVES_ALERT alert=FLEET_ETA_NOT_RANKING` never appears; the offers' predicted minutes (`trip_offer.pickup_minutes`) against the real rides.
- **Once a month,** `python -m fleet_eta evaluate` on the last month's trips. It shows the model's error in minutes against today's rule, for each leg. If the model no longer beats today's rule, retrain it or switch it off.

Once a month, publish a short fleet summary to riders:
- the middle pay per online hour and its spread;
- the share of orders that went by fair turns;
- kitchen waits;
- what changed and why.

New York's regulator publishes figures like these every quarter [29]. No Indian platform publishes the spread of rider pay.

## 9. Next, when the data says so

| Step | Start when | What |
|---|---|---|
| Offers timed to the food | **Built, switched off** (`CRAVES_DELIVERY_FOOD_TIMED_DISPATCH_ENABLED`). It acts only while `CRAVES_FLEET_ETA_MODE=live` with a version whose ranking passed, and while dispatch is live; otherwise orders start 10 minutes before ready, as today. Turn it on once 500 legs are delivered, a version's ranking is `better`, the kitchen correction (`CRAVES_DELIVERY_READY_CORRECTION_ENABLED`) has been on for two weeks, and `kitchen_wait` shows most kitchens over 10 minutes at the median for two weeks. | The search starts at predicted ready (the chef's promise plus the kitchen's correction) − the model's minutes to the kitchen for the 3 free riders nearest it (their middle figure) − 2 minutes. It never starts earlier than 10 minutes before ready, as today, and never later than 2 minutes before. With no free rider in range, it starts 10 minutes before. When the order comes due, its riders are looked at again: if they would now arrive more than 3 minutes early, it waits until they would meet the food. Uber starts its search this way and narrows it as it retries (research R16, item 18). A waiting order stays scheduled, so the chef's ready tap still starts it at once; each wait is over 3 minutes and none goes past 2 minutes before ready. Every decision logs `FOOD_TIMED_DISPATCH`. Chefs have no "need more time" tap yet: today a ready time only moves earlier, with the ready tap. Meituan cut rider waiting by 51% in a trial [24]. FoodMatch cut it by about 40% on Swiggy data [13]. |
| Two orders per trip | `batching_candidates` 15% or more while `rider_busy_share` is over 60% (blueprint C7) | Same kitchen or a close drop, only when the cooking time leaves room. |
| Matching all open orders together | **Built in Phase 5, switched off** (`CRAVES_FLEET_ENGINE_JOINT`, with the fleet engine live). Turn it on when `jointChanged` (orders whose riders sharing out together would change, against first come; counted in shadow and live) is 5% or more of peak orders for two weeks; 14 days' notice to riders first. | The fleet engine ranks the orders waiting in one map block together, in milliseconds: every order gets one rider before any gets a second, as many orders as possible get a rider, then riders are shared out in fair-turn order (Hungarian method; greedy beyond a size limit or under load). Offers still go to one rider at a time. The industry has moved here [19][23][25]. FoodMatch cut extra delivery time by 30% against greedy dispatch [13]. `SCALE.md`, "Matching". |
| Ranking by predicted travel time | **Built in Phase 5, switched off** (`CRAVES_FLEET_ETA_MODE`, and the dispatch policy's "rank by travel time"). Start once 500 legs are delivered and a trained version beats today's rule: a week in shadow, then live (minutes shown); rank by it once a version's ranking passes, with 14 days' notice. | The travel-time model (§2): the offer's minutes, the chef's arrival time and, by the policy rule, who hears first come from a model trained on Craves's own trips, served in Java by both integration-service and the fleet engine. |
| Rain mode | **Built, switched off** (§2, "Rain mode"). Serve the notice before the June 2027 monsoon, then switch it on in heavy rain; the automatic switch once the travel-time model is live. | At least 45 s to accept, at most 2 rounds, the search 5 minutes earlier and the rate card's rain top-up on each offer; severe sends new orders straight to Borzo or Pidge. |
| Suggested limits by vehicle | Bicycle riders join | Suggest 3 km for a bicycle on the Profile chips. Never impose it. |
| Weekly payslip | Riders or the lawyer ask | A PDF per week in the rider's language, from the earnings already shown. |
| Many riders | **Built in Phase 5, switched off** (`CRAVES_FLEET_ENGINE_MODE`): shadow first, live once shadow agrees (`GO-LIVE.md` §9) | The fleet engine: rider state in Redis, one GEO set per 0.05° block, events on Redis Streams in 16 partitions, one matching loop per block, every solve time-limited with a greedy fallback, replicas sharing the partitions. Event Hubs (Kafka) replaces the streams past the limits in `SCALE.md`. |

Heading home (riders asked for it) was built in Phase 5: §4.

Known shortcuts in today's code, each marked `shortcut:` in the code:
- `FleetDispatcher.standings` runs 3 queries per rider in the band. That is fine for tens of riders; batch them past about 50 in a band. The fleet engine keeps standings in Redis instead; its feed still reads them with 2 queries per rider (`FleetEngineFeed.standing`), fine to about 1,000 riders on a shift.
- Each order asks the couriers for one quote, kept on the trip (`trip.courier_quote_paise`, V179) for every later round; two workers racing may still ask twice, but both decide with the first quote stored.
- A rider's data copy reads `trip` by rider, and `trip` has no full index on `rider_id`. Add one if copies get slow.
- An order waiting for the food (offers timed to the food) keeps its first `dispatch_at` in `delivery_command`; its `FOOD_TIMED_DISPATCH … held=true` line says when it went. A ready tap during the wait logs a harmless "Could not cancel superseded delivery schedule" warning, as that message was already used.

## 10. Not built, on purpose

- **Decline cooldowns or lost turns.** The research brief suggested skipping a rider for 10 minutes after a decline, to curb cherry-picking. Telangana s.13(3)(b) forbids any adverse consequence for declining.
- **Pressure on acceptance or presence:** acceptance or cancellation rates, ratings in dispatch, tiers, streaks, login-hour bonuses, fines for missed slots. In 2021, one rejection in 100 could drop a Zomato rider a tier [27]. In 2024, 87% of riders surveyed said ID blocking had affected them [31].
- **Priority for riders who auto-accept**, as Grab gives [26]. It punishes riders who read an offer first.
- **Riders bidding against each other** for orders.
- **Hidden scores of any kind**, fraud and risk scores included. Any flag goes to a person, who decides with notice.
- **Automatic deactivation.**
- **Delivery-time promises that riders pay for**, and countdowns on a trip.
- **Background location**, emotion or chat analysis, and face matching against a database [2][7].
- **Unlimited rider sign-ups** (§7).

## 11. The law, and open questions

| Requirement | Source | In Craves |
|---|---|---|
| Explain the system in the rider's language | Telangana s.12(1) [1]; EU PWD Art 9 [2]; ILO C193 Art 13 [3] | Terms → "How you get orders"; this file |
| 14 days' notice of changed terms | Telangana s.13(2) [1] | Rate cards, the detour and the offer rules (code and trigger); rain mode before its first use (served with its rate card; the console asks) |
| Declining carries no consequence | Telangana s.13(3)(b) [1] | Nothing reads declines |
| Explain each decision | EU PWD Art 11 [2]; C-203/22 [9] | `trip_offer.reason`, the offer line, the data copy |
| A person decides suspensions and terminations | Telangana s.14 [1]; EU PWD Art 10(5) [2] | Due process |
| Data access | DPDP s.11 [4]; ILO C193 Art 16 [3] | `/my-data` |
| No undue pressure | EU PWD Art 12 [2]; ILO C193 Art 5 [3] | No trip countdowns; breaks |
| Check the system regularly | EU PWD Arts 8 and 10 [2]; Garante 2021 [6] | Weekly pilot health; a replay before each rule change |
| Grievance officer, with reasoned orders in 30 days | Telangana ss.22–24 [1] | Support issues (fixed within 72 h). The in-app link to the State portal comes once the portal exists. |

For the lawyer:
1. **Is the Act in force?** Telangana issued G.O.Ms.No. 7 on 22 Jun 2026 "regarding implementation". If it brought the Act into force, ss.12–14 apply now.
2. **Radius and time to accept.** Should changes to either need 14 days' notice? Today, only the detour and the offer rules do.
3. **Translations.** The Telugu and Hindi wording for fair turns and breaks. The strings exist and wait for native review (P2-08).
4. **The State's data feed (s.21),** once its format is published.
5. **The rule of 11 Nov 2026 started without notice.** How orders are offered changed that day (20 s, riders asked again for 5 minutes, no cost guard) at the owner's decision, with riders shown the new rules under Terms from the same moment. Does s.13(2) ask for anything further, such as a message to the riders?

## Sources

1. Telangana Platform Based Gig Workers Act, 2026 (Act 21), PRS India: https://prsindia.org/files/bills_acts/acts_states/telangana/2026/Act21of2026TG.pdf
2. Directive (EU) 2024/2831 on platform work, EUR-Lex: https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX:32024L2831
3. ILO Convention C193, decent work in the platform economy (12 Jun 2026): https://www.ilo.org/sites/default/files/2026-06/ILC114-Instrument%20C.193-EN.pdf
4. Digital Personal Data Protection Rules 2025, PIB: https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf
5. Bologna tribunal: Deliveroo's "Frank" was discriminatory (31 Dec 2020), Mind: https://www.mind.eu.com/rh/en/article/italy-deliveroos-long-used-algorithm-was-discriminatory-and-hindered-the-right-to-strike-rules-bologna-tribunal
6. Garante fines Foodinho €2.6m (2021), Covington Inside Privacy: https://www.insideprivacy.com/gdpr/italian-supervisory-authority-fines-foodinho-over-its-use-of-performance-management-algorithms/
7. Garante fines Foodinho €5m (2024), Eurofound: https://apps.eurofound.europa.eu/platformeconomydb/italy-privacy-authority-fines-foodinho-5-million-euro-for-rider-data-breaches-110198
8. Amsterdam Court of Appeal, drivers v Uber and Ola (4 Apr 2023), Fieldfisher: https://www.fieldfisher.com/en/insights/amsterdam-court-of-appeal-rules-in-favour-of-uber-and-ola-cabs-drivers
9. CJEU C-203/22 on automated decisions and trade secrets, Covington Inside Privacy: https://www.insideprivacy.com/gdpr/cjeu-clarifies-gdpr-rights-on-automated-decision-making-and-trade-secrets/
10. Uber BV v Aslam (19 Feb 2021), UK Supreme Court: https://www.supremecourt.uk/press-summary/uksc-2019-0029.html
11. Seattle App-Based Worker Minimum Payment Ordinance: https://www.seattle.gov/laborstandards/ordinances/app-based-worker-ordinances/app-based-worker-minimum-payment-ordinance
12. Gupta et al., FairFoody: Bringing in Fairness in Food Delivery (AAAI 2022): https://arxiv.org/pdf/2203.08849
13. Joshi et al., FoodMatch (ICDE 2021, Swiggy data): https://arxiv.org/pdf/2008.12905
14. Nair et al., Gigs with Guarantees (WORK4FOOD, IJCAI 2022): https://arxiv.org/pdf/2205.03530
15. Singh, Das and Chakraborty, FairAssign (FAccT 2023): https://www.cse.iitd.ac.in/~abhijnan/papers/singh_FairAssign_FAccT23.pdf
16. Sühr et al., Two-Sided Fairness for Repeated Matchings (KDD 2019): https://lamarr01.cs.tu-dortmund.de/LEHRE/SEMINARE/WS2021/TrustworthyAIMachineLearning/literature/suehr2019.pdf
17. Castro, Ma, Nazerzadeh and Yan, Randomized FIFO Mechanisms (2021): https://arxiv.org/pdf/2111.10706
18. Basık et al., Fair Task Allocation in Crowdsourced Delivery (2018): https://arxiv.org/pdf/1807.02987
19. DoorDash Engineering, Using ML and Optimization to Solve DoorDash's Dispatch Problem (2021): https://careersatdoordash.com/?p=5342
20. DoorDash Help, How to accept an offer: https://help.doordash.com/en-us/dashers/article/how-to-accept-an-order
21. Wolt, Algorithmic transparency: courier partners (2024): https://press.wolt.com/en-WW/237304-algorithmic-transparency-courier-partners/
22. Gojek, How we use machine learning to match drivers and riders: https://blog.gojek.io/how-we-use-machine-learning-to-match-drivers-riders
23. Liang et al., Meituan's real-time intelligent dispatching algorithms (INFORMS Journal on Applied Analytics, 2024): https://pubsonline.informs.org/doi/fpi/10.1287/inte.2023.0084
24. ifeng Tech, Meituan publishes its order-allocation rules (2021): https://tech.ifeng.com/c/8AvaHZwlpMa
25. InfoQ, Predicting time to cook, arrive and deliver at Uber Eats (2019): https://www.infoq.com/articles/uber-eats-time-predictions
26. Grab, How does Grab match trips and orders to partners? (2022, updated 2023): https://www.grab.com/sg/blog/public-policy/how-does-grab-match-trips-and-orders-to-driver-and-delivery-partners/
27. Rest of World, A tiny tweak to Zomato's algorithm (2021): https://restofworld.org/2021/how-a-small-change-to-zomatos-algorithm-created-havoc-for-delivery-riders/
28. UOC, Free-login riders study (2022): https://www.uoc.edu/es/news/2022/004-freelogin-riders-reparto-comida
29. NYC DCWP, Delivery worker pay report (2024): https://www.nyc.gov/site/dca/news/028-24/new-report-shows-mayor-adams-commissioner-mayuga-deliver-delivery-workers-significantly
30. Fairwork India Ratings 2024: https://production.ruralindiaonline.org/uploads/Fairwork_India_Ratings_2024_3978a6c53b.pdf
31. PAIGAM and University of Pennsylvania, Prisoners on Wheels? (2024): https://tgpwu.org/wp-content/uploads/2024/03/Report-Final-Print-1.pdf
32. NDMA heat advisory for gig work (2025), Mongabay India: https://india.mongabay.com/2025/08/gig-work-heats-up-disaster-body-steps-in-with-advisory/
33. Blinkit drops its 10-minute claim after the Labour Minister intervenes (13 Jan 2026), The Week (PTI): https://www.theweek.in/wire-updates/business/2026/01/13/blinkit-drops-10-minute-delivery-claim-after-labour-min-intervenes-swiggy-zepto-may-follow-suit.html
34. Uber, Understanding acceptance and cancellation rates (2025): https://www.uber.com/en-MX/blog/understanding-acceptance-and-cancellation-rates/
35. Agarwal (Swiggy), via Akka, 2x latency improvement in Swiggy's ML and AI platform (29 Feb 2024): https://akka.io/blog/2x-latency-improvement-in-swiggy-ml-and-ai-platform
