import React, {useEffect, useRef, useState} from 'react';
import {BackHandler} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import {useQueryClient, type UseQueryResult} from '@tanstack/react-query';
import {useReducedMotionPreference} from '../../../design/reducedMotion';
import type {RiderMe, RiderProfile} from '../api/contract';
import {BottomAction} from '../components/BottomAction';
import {registerPhone} from '../components/RiderRuntime';
import {SignInFrame} from '../components/SignInFrame';
import {StageBar} from '../components/StageBar';
import {CardsSkeleton, ProblemCard} from '../components/StateCard';
import {applicationOf} from '../domain/application';
import {isPaper, itemDone, nextItem, reachable, STAGE_IDS, stageItems, stageOf, type ApplyState, type StageId} from '../domain/applySteps';
import {useRiderShell, type RiderNav} from '../navigation';
import {riderApiMode} from '../riderConfig';
import {riderKeys, useProfile, useRecheck} from '../state/riderQueries';
import {useStrings} from '../strings/StringsProvider';
import {Fixes, Sent} from './apply/ApplyAfter';
import {ApplyHub} from './apply/ApplyHub';
import {NameStep, PayoutStep, VehicleStep, type AboutDraft, type VehicleChoice} from './apply/ApplyForms';
import {PaperStep} from './apply/PaperStep';
import {nameWords} from './SignUpForms';

// One application, one decision (docs/riders/FLOWS.md), applied for in three steps, one thing per screen (prototype v15).
// Then ops checks everything at once, and the rider sees whose turn it is: still applying (theirs), sent (ops's) or fixes
// asked (theirs again). Where it stands is worked out from /profile (domain/application), what is left from that
// (domain/applySteps); this screen only remembers where the rider is and what they put off for now.

/** Android's back button goes back a screen, but only while this screen is on top (SOS and the demo panel close first). */
function useStepBack(back?: () => void) {
  const navigation = useNavigation<RiderNav>();
  const latest = useRef(back);
  latest.current = back;
  const enabled = Boolean(back);
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused() || !latest.current) {
        return false;
      }
      latest.current();
      return true;
    });
    return () => subscription.remove();
  }, [enabled, navigation]);
}

/**
 * Someone signed in who isn't working yet: not signed up (NOT_RIDER) or applied and waiting (PENDING). A new rider gives
 * the name, then the vehicle, which sends the sign-up (no paper can go before it); then the papers and the payout account,
 * in any order from the three steps.
 */
export function ApplicationScreen({me}: {me: RiderMe}) {
  const {strings} = useStrings();
  const t = strings.account.apply.three;
  const shell = useRiderShell();
  const queryClient = useQueryClient();
  // Read once here, so a screen that opens later already knows it.
  const still = useReducedMotionPreference();
  const applied = me.status === 'PENDING';
  const profile = useProfile(applied);
  // Where the rider is: the hub, 'name', 'vehicle', 'payout' or a paper's type.
  const [at, setAt] = useState('hub');
  // Papers the rider doesn't have with them right now, for this visit.
  const [later, setLater] = useState<string[]>([]);
  const [about, setAbout] = useState<AboutDraft>({name: me.name, adult: applied});
  const [named, setNamed] = useState(false);
  const [vehicle, setVehicle] = useState<VehicleChoice>({plate: ''});
  // The rider sent something ops asked for again: say it went.
  const [again, setAgain] = useState(false);
  const [payoutFix, setPayoutFix] = useState(false);
  const application = applied && profile.data ? applicationOf(profile.data) : undefined;
  const [seenStage, setSeenStage] = useState(application?.stage);
  if (application?.stage !== seenStage) {
    setSeenStage(application?.stage);
    // A new round of fixes starts without the note that the last ones went.
    if (application?.stage === 'FIX') {
      setAgain(false);
    }
    // Ops's decision (or the last thing sent) moves the application on: it starts again from the top.
    if (seenStage && application) {
      setAt('hub');
      setPayoutFix(false);
    }
  }
  // invalidateQueries resolves on a failed request too: the first error, if any, comes back for Check now to show.
  const recheck = async () => {
    const keys = [riderKeys.me, riderKeys.profile];
    await Promise.all(keys.map(queryKey => queryClient.invalidateQueries({queryKey})));
    return keys.map(queryKey => queryClient.getQueryState(queryKey)?.error).find(Boolean);
  };
  useRecheck(recheck, application?.stage === 'REVIEW');
  // The phone the rider applies on hears ops's decision as a push (P6-04); without it the app still checks every 15 s.
  useEffect(() => {
    if (applied && riderApiMode === 'live') {
      registerPhone().catch(() => undefined);
    }
  }, [applied]);

  const state: ApplyState = {signedUp: applied, named, kind: vehicle.kind, application};
  const applying = !applied || application?.stage === 'APPLY';
  // The steps done when the hub last showed: one finished since then sweeps green once.
  const shownDone = useRef<StageId[] | undefined>(undefined);
  const doneStages = STAGE_IDS.filter(stage => stageItems(stage, state).every(item => itemDone(item, state)));
  const onHub = applying && at === 'hub' && (!applied || Boolean(application));
  const just = onHub && shownDone.current ? doneStages.find(stage => !shownDone.current?.includes(stage)) : undefined;
  useEffect(() => {
    if (onHub) {
      shownDone.current = doneStages;
    }
  });

  /** The next thing after `from` in its step, not done and not put off; the hub once the step has nothing left. */
  function advance(from: string, now: ApplyState = state, putOff: readonly string[] = later) {
    const items = stageItems(stageOf(from), now);
    const next = items.slice(items.indexOf(from) + 1).find(item => !itemDone(item, now) && !putOff.includes(item));
    setAt(next ? reachable(next, now) : 'hub');
  }
  /** Back: the thing before in this step (as drawn), or the hub. */
  function previous(item: string) {
    const items = stageItems(stageOf(item), state);
    const index = items.indexOf(item);
    setAt(index > 0 ? reachable(items[index - 1], state) : 'hub');
  }
  /**
   * A step's card: its first thing not done or put off, else its first not done, else its first (to correct it). Before
   * the sign-up a step whose papers can't go yet opens its own first thing (the name) rather than another step's.
   */
  function open(stage: StageId) {
    const items = stageItems(stage, state);
    const first = items.find(item => !itemDone(item, state) && !later.includes(item)) ?? items.find(item => !itemDone(item, state)) ?? items[0];
    const target = reachable(first, state);
    setAt(items.includes(target) ? target : reachable(items[0], state));
  }
  const bar = (item: string) => {
    const stage = stageOf(item);
    return (
      <StageBar
        name={t.stages[stage]}
        marks={stageItems(stage, state).map(each => (each === item ? 'now' : itemDone(each, state) ? 'done' : 'todo'))}
      />
    );
  };
  const toHub = () => setAt('hub');

  // Signed up a moment ago: /me says PENDING and the papers load; nothing to send (or go back to) before then.
  const loading = (applied && !application) || (!applied && at !== 'hub' && isPaper(at));
  useStepBack(
    loading
      ? undefined
      : application?.stage === 'FIX'
        ? payoutFix
          ? () => setPayoutFix(false)
          : undefined
        : applying && at !== 'hub'
          ? () => (isPaper(at) ? previous(at) : toHub())
          : undefined,
  );

  const signOut = () => shell.signOut();
  if (loading) {
    return <Loading me={me} profile={profile} onSignOut={signOut} />;
  }
  if (application?.stage === 'REVIEW' && profile.data) {
    return <Sent me={me} profile={profile.data} again={again} onCheck={recheck} />;
  }
  if (application?.stage === 'FIX') {
    return payoutFix ? (
      <PayoutStep
        me={me}
        fix
        still={still}
        supportPhone={me.supportPhone}
        onBack={() => setPayoutFix(false)}
        onSent={() => {
          setAgain(true);
          setPayoutFix(false);
        }}
      />
    ) : (
      <Fixes me={me} application={application} again={again} onFixPayout={() => setPayoutFix(true)} onFixed={() => setAgain(true)} />
    );
  }

  switch (at) {
    case 'hub':
      return (
        <ApplyHub
          state={state}
          later={later}
          just={just}
          still={still}
          supportPhone={me.supportPhone}
          onOpen={open}
          onNext={() => {
            const next = nextItem(state, later);
            if (next) {
              setAt(reachable(next, state));
            }
          }}
          onSignOut={signOut}
        />
      );
    case 'name':
      return (
        <NameStep
          me={me}
          draft={about}
          payoutSent={Boolean(profile.data?.payoutAccountSubmitted)}
          supportPhone={me.supportPhone}
          bar={bar('name')}
          onBack={toHub}
          onNext={draft => {
            setAbout(draft);
            setNamed(true);
            // The sign-up takes the name together with the vehicle: a new rider, or a new name, goes there next.
            if (!applied || nameWords(draft.name) !== nameWords(me.name)) {
              setAt('vehicle');
            } else {
              advance('name', {...state, named: true});
            }
          }}
        />
      );
    case 'vehicle':
      return (
        <VehicleStep
          me={me}
          profile={profile.data}
          about={about}
          choice={vehicle}
          onChoice={setVehicle}
          supportPhone={me.supportPhone}
          bar={bar('vehicle')}
          onBack={toHub}
          onDone={kind => advance('vehicle', {...state, signedUp: true, kind})}
        />
      );
    case 'payout':
      return (
        <PayoutStep
          me={me}
          fix={application?.payout === 'RETURNED'}
          still={still}
          supportPhone={me.supportPhone}
          bar={bar('payout')}
          onBack={toHub}
          onSent={() => advance('payout')}
        />
      );
    default:
      return (
        <PaperStep
          key={at}
          type={at}
          doc={application?.documents.find(doc => doc.type === at)}
          still={still}
          supportPhone={me.supportPhone}
          bar={bar(at)}
          onBack={() => previous(at)}
          onNext={() => advance(at)}
          onLater={() => {
            const putOff = later.includes(at) ? later : [...later, at];
            setLater(putOff);
            advance(at, state, putOff);
          }}
        />
      );
  }
}

function Loading({me, profile, onSignOut}: {me: RiderMe; profile: UseQueryResult<RiderProfile>; onSignOut: () => void}) {
  const {strings} = useStrings();
  return (
    <SignInFrame supportPhone={me.supportPhone} testID="rider-application-loading">
      {profile.isError ? (
        <ProblemCard error={profile.error} onRetry={() => profile.refetch()} testID="rider-documents-problem" />
      ) : (
        <CardsSkeleton cards={2} testID="rider-documents-loading" />
      )}
      <BottomAction label={strings.account.signOut} variant="neutral" size="compact" onPress={onSignOut} testID="rider-sign-out" />
    </SignInFrame>
  );
}
