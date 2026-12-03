import React, {useCallback, useEffect, useRef, useState} from 'react';
import {useIsFocused} from '@react-navigation/native';
import {useQueryClient} from '@tanstack/react-query';
import type {DeliverBody, FailBody, Trip, TripAction} from '../api/contract';
import {idempotencyKey} from '../api/riderApi';
import {BottomAction} from '../components/BottomAction';
import {RiderHeader} from '../components/RiderHeader';
import {CardsSkeleton, ProblemCard} from '../components/StateCard';
import {RiderScreen, Title} from '../components/ui';
import {useRiderShell, type RiderScreenProps} from '../navigation';
import {riderOnlineService, type ReachedPrompt} from '../native/riderOnlineService';
import {riderKeys, useActiveTrip, useRiderMe} from '../state/riderQueries';
import {displayedStep} from '../domain/tripSteps';
import {tripQueue, usePendingEntries, useRefusals} from '../state/tripQueue';
import {useStrings} from '../strings/StringsProvider';
import {CravesChecking, Deliver, ToCustomer, type OtpError} from './trip/Dropoff';
import {NotAnswering} from './trip/NotAnswering';
import {call} from './trip/parts';
import {AtKitchen, ToKitchen} from './trip/Pickup';
import {TripEnd} from './trip/TripEnd';

/** The step each notification action belongs to; tapped on another step it is ignored. */
const STEP_OF_TAP: Partial<Record<TripAction, Trip['step']>> = {'arrived-pickup': 'TO_KITCHEN', 'picked-up': 'AT_KITCHEN', 'arrived-drop': 'PICKED_UP'};

export function TripScreen({navigation}: RiderScreenProps<'Trip'>) {
  const {strings} = useStrings();
  const t = strings.trip;
  const {riderId} = useRiderShell();
  const queryClient = useQueryClient();
  const active = useActiveTrip();
  const supportPhone = useRiderMe().data?.supportPhone;
  // Keep the last trip we saw: once it ends the server may stop returning it.
  const [trip, setTrip] = useState<Trip | null>(active.data ?? null);
  const [otp, setOtp] = useState('');
  const [otpError, setOtpError] = useState<OtpError | null>(null);
  const [notAnswering, setNotAnswering] = useState(false);
  // The customer came out while Craves decides: back to the code boxes, until the rider turns away again.
  const [typingCode, setTypingCode] = useState(false);
  // When the rider tapped Call at the door; the customer-not-answering steps show each time.
  const [callTimes, setCallTimes] = useState<number[]>([]);
  // A step on its way to the server: with the native outbox its first try is not in `entries`.
  const [sending, setSending] = useState(false);
  // "Reached <kitchen>?" from the native service (R-03); the heads-up's Yes arrives already answered.
  const [reached, setReached] = useState<ReachedPrompt | null>(null);
  const focused = useIsFocused();
  // Steps whose first try is over and still wait: the screen shows where they lead. A step on its first try shows when
  // the server answers (its button is busy), so a delivery code is never "saved" while it is being checked.
  const entries = usePendingEntries(riderId, trip?.tripId);
  const queued = entries.filter(e => e.deferred);
  const pending = queued.length;
  // Only a code typed offline is kept refused (tripQueue keepRefusal): the rider was told to go, so they aren't at the door.
  const awayFromDoor = useRefusals(riderId, trip?.tripId).some(r => r.code === 'OTP_INVALID' || r.code === 'OTP_LOCKED');

  useEffect(() => {
    if (active.data) {
      setTrip(active.data);
    }
  }, [active.data]);

  // Ops cancelled, released or handed over the trip, or the order was cancelled: the server no longer lists it and the
  // rider's notice says why. With nothing of it left to send, back to waiting instead of a step nobody can take.
  // Only from the top of the stack (popTo leaves from the focused route: it would close SOS or an offer over the trip).
  const shownStep = trip ? displayedStep(trip.step, queued) : null;
  const gone = focused && !sending && active.isSuccess && active.data === null && entries.length === 0 && shownStep !== null
    && shownStep !== 'DELIVERED' && shownStep !== 'FAILED' && shownStep !== 'CANCELLED';
  const {refetch} = active;
  useEffect(() => {
    if (!gone) {
      return undefined;
    }
    // Asked once more first: a fetch that started before Accept cached the trip can still answer "no trip".
    let current = true;
    refetch().then(result => {
      if (current && result.status === 'success' && result.data === null) {
        queryClient.invalidateQueries({queryKey: riderKeys.all});
        navigation.popTo('Tabs');
      }
    });
    return () => {
      current = false;
    };
  }, [gone, navigation, queryClient, refetch]);

  // A wrong or locked OTP shows by the boxes, also when the queue replays a code sent while offline. A replayed step
  // that went through brings the server's trip before it leaves the queue, so the step on screen never goes back.
  const tripId = trip?.tripId;
  useEffect(() => {
    const off = riderOnlineService.onReached(setReached);
    riderOnlineService.pendingReached().then(prompt => prompt && setReached(prompt));
    return off;
  }, []);

  // A step tapped on the trip notification (R-04) posts once this screen shows that step; a stale tap does nothing.
  const runRef = useRef<(action: TripAction) => Promise<boolean>>(async () => false);
  useEffect(() => {
    if (!focused || !trip) {
      return;
    }
    const tapped = riderOnlineService.takeStepTap();
    if (tapped && STEP_OF_TAP[tapped] === displayedStep(trip.step, queued)) {
      runRef.current(tapped);
    }
  }, [focused, trip, queued]);

  useEffect(() => {
    const offSent = tripQueue.onSent((entry, sent) => {
      if (entry.tripId === tripId) {
        setTrip(sent);
      }
    });
    const off = tripQueue.onRejected((entry, info) => {
      if (entry.tripId !== tripId || entry.action !== 'delivered') {
        return;
      }
      if (info.code === 'OTP_LOCKED') {
        setOtpError({lockedMessage: info.message});
      } else if (info.code === 'OTP_INVALID') {
        setOtpError({attemptsLeft: info.attemptsLeft});
      }
    });
    return () => {
      offSent();
      off();
    };
  }, [tripId]);

  // Another trip on this screen (an offer accepted over it): nothing from the last door carries over.
  useEffect(() => {
    setOtp('');
    setOtpError(null);
    setNotAnswering(false);
    setTypingCode(false);
    setCallTimes([]);
  }, [tripId]);

  // Craves decided at the door: the server no longer lists the trip as active, but its location answer says how it ended,
  // so the rider sees that here instead of being sent back to waiting with no word (also any other ending it reports).
  useEffect(
    () =>
      riderOnlineService.onTripChanged(change => {
        if (change.step === 'DELIVERED' || change.step === 'FAILED') {
          setTrip(shown =>
            shown && shown.tripId === change.tripId && change.version > shown.version ? {...shown, step: change.step, version: change.version} : shown,
          );
        }
      }),
    [],
  );

  // Stable, so the not-answering view keeps one system Back listener.
  const showDeliver = useCallback(() => setNotAnswering(false), []);

  if (!trip) {
    if (active.isLoading) {
      return (
        <RiderScreen plain header={<RiderHeader />} testID="rider-trip-loading">
          <CardsSkeleton cards={3} />
        </RiderScreen>
      );
    }
    if (active.isError) {
      // Steps already tapped stay queued on the phone and go when it reaches Craves; the trip just can't be shown yet.
      return (
        <RiderScreen plain header={<RiderHeader />} testID="rider-trip-error">
          <ProblemCard error={active.error} onRetry={() => active.refetch()} testID="rider-trip-problem" />
        </RiderScreen>
      );
    }
    return (
      <RiderScreen
        plain
        header={<RiderHeader />}
        footer={<BottomAction label={t.backToWaiting} onPress={() => navigation.popTo('Tabs')} />}>
        <Title>{t.ended}</Title>
      </RiderScreen>
    );
  }

  // The server's step with this trip's queued steps applied: a restart opens where the rider left off (blueprint A3).
  const step = displayedStep(trip.step, queued);
  const reachedHere = reached && reached.tripId === trip.tripId && step === 'TO_KITCHEN' ? reached : null;

  /** Sends a step through the offline queue; false when the server refused it. A queued step shows at once (the queue's entries). */
  async function run(action: TripAction, body?: DeliverBody | FailBody): Promise<boolean> {
    if (!trip) {
      return false;
    }
    // Retried OTPs need a new key, or the server would replay the first (wrong) answer.
    const attempt = action === 'delivered' ? Date.now() : undefined;
    if (action === 'arrived-pickup') {
      riderOnlineService.reachedDone();
      setReached(null);
    }
    setSending(true);
    const outcome = await tripQueue.enqueue({
      riderId,
      tripId: trip.tripId,
      action,
      key: idempotencyKey(action, trip.tripId, riderId, attempt),
      body,
      // When and where the rider tapped: the server counts the step from then, even if it syncs much later.
      occurredAt: Date.now(),
      fix: riderOnlineService.lastFix(),
    }).finally(() => setSending(false));
    if (outcome.kind === 'sent') {
      queryClient.setQueryData(riderKeys.activeTrip, outcome.trip);
      setTrip(outcome.trip);
    }
    return outcome.kind !== 'rejected';
  }

  runRef.current = run;

  function backToWaiting() {
    queryClient.setQueryData(riderKeys.activeTrip, null);
    queryClient.invalidateQueries({queryKey: riderKeys.all});
    navigation.popTo('Tabs');
  }

  if (step === 'DELIVERED' || step === 'FAILED' || step === 'CANCELLED') {
    return (
      <TripEnd
        trip={trip}
        step={step}
        syncing={pending > 0}
        otpWaiting={queued.some(e => e.action === 'delivered' && (e.body as DeliverBody | undefined)?.method === 'OTP')}
        onReport={() => navigation.navigate('TripDetail', {tripId: trip.tripId})}
        onBack={backToWaiting}
      />
    );
  }

  if (step === 'TO_KITCHEN') {
    return (
      <ToKitchen
        trip={trip}
        run={run}
        syncing={pending > 0}
        reached={reachedHere}
        onNotYet={() => {
          riderOnlineService.reachedNotYet();
          setReached(null);
        }}
      />
    );
  }

  if (step === 'AT_KITCHEN') {
    return <AtKitchen trip={trip} run={run} syncing={pending > 0} />;
  }

  if (step === 'PICKED_UP') {
    return <ToCustomer trip={trip} run={run} syncing={pending > 0} />;
  }

  // AT_DROP: the customer's OTP first. When nobody answers (two calls and the wait, then ask-craves), or the code can't be
  // used any more, Craves decides: ops calls the customer, then the rider. Only the right code or ops ends the trip.
  const callCustomer = () => {
    setCallTimes(list => [...list, Date.now()]);
    call(trip.customer.phone);
  };
  const codeLocked = otpError?.lockedMessage !== undefined;
  const cravesChecking = trip.opsCheckSince !== undefined || codeLocked || queued.some(e => e.action === 'ask-craves');

  if (cravesChecking && (codeLocked || !typingCode)) {
    return (
      <CravesChecking
        trip={trip}
        syncing={pending > 0}
        locked={codeLocked}
        away={awayFromDoor}
        supportPhone={supportPhone}
        onCall={callCustomer}
        onCode={() => {
          setTypingCode(true);
          // If the ask is refused after all, "Customer not answering?" starts from the boxes, not mid-steps.
          setNotAnswering(false);
        }}
      />
    );
  }

  if (notAnswering && !cravesChecking) {
    return <NotAnswering trip={trip} run={run} syncing={pending > 0} callTimes={callTimes} onCall={callCustomer} onBack={showDeliver} />;
  }

  return (
    <Deliver
      trip={trip}
      run={run}
      syncing={pending > 0}
      otp={otp}
      setOtp={setOtp}
      otpError={otpError}
      onCall={callCustomer}
      onNotAnswering={() => (cravesChecking ? setTypingCode(false) : setNotAnswering(true))}
    />
  );
}
