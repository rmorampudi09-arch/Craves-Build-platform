import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Pressable, StyleSheet, Text, Vibration, View} from 'react-native';
import {Icon} from '../../../../shared/components';
import {borderWidth, colors, font, indicLine, spacing, themedStyles, typography} from '../../theme';
import {BottomAction} from '../../components/BottomAction';
import {Pop} from '../../components/Picks';
import {SignInFrame, SignInTitle, signInStyles} from '../../components/SignInFrame';
import {itemDone, itemsLeft, nextItem, STAGE_IDS, stageItems, stageOf, type ApplyState, type StageId} from '../../domain/applySteps';
import {useStrings} from '../../strings/StringsProvider';
import {ITEM_ICON} from './parts';

/** done: sent or on file; back: ops sent it back; later: put off for now; todo: not yet. */
type Mark = 'done' | 'back' | 'later' | 'todo';

// The prototype's "a step is done" buzz: short, gap, short.
const DONE_BUZZ = [0, 12, 60, 18];

/**
 * The three steps (prototype v15 "The 3 steps"): how many are left, the mobile number already done, and a card per step
 * with a small picture of each thing in it. Start or Continue opens the next thing to do; a card opens its own first one.
 * A step finished since the hub last showed sweeps green once.
 */
export function ApplyHub({
  state,
  later,
  just,
  still,
  supportPhone,
  onOpen,
  onNext,
  onSignOut,
}: {
  state: ApplyState;
  later: readonly string[];
  just?: StageId;
  /** Reduce motion, as the screen read it. */
  still: boolean;
  supportPhone: string;
  onOpen: (stage: StageId) => void;
  onNext: () => void;
  onSignOut: () => void;
}) {
  const {strings, language} = useStrings();
  const t = strings.account.apply.three;
  const items = STAGE_IDS.map(stage => stageItems(stage, state));
  const left = items.map(list => list.filter(item => !itemDone(item, state)).length);
  const open = left.filter(Boolean).length;
  const begun = items.some(list => list.some(item => itemDone(item, state)));
  const next = nextItem(state, later);
  const mark = (item: string): Mark => {
    if (itemDone(item, state)) {
      return 'done';
    }
    const status = item === 'payout' ? state.application?.payout : state.application?.documents.find(doc => doc.type === item)?.status;
    return status === 'REJECTED' || status === 'EXPIRED' || status === 'RETURNED' ? 'back' : later.includes(item) ? 'later' : 'todo';
  };

  return (
    <SignInFrame
      supportPhone={supportPhone}
      footer={<BottomAction label={begun ? t.goOn : t.begin} onPress={onNext} testID="rider-apply-start" />}
      testID="rider-apply-hub">
      {/* "3 steps to start" until the first thing is in, then what is left. */}
      <SignInTitle>{begun ? t.left(open) : t.start}</SignInTitle>
      <Text style={signInStyles.sub}>{begun ? t.minutes(Math.max(1, Math.round(itemsLeft(state).length / 2))) : t.takes}</Text>
      <HubBar parts={[1, ...items.map((list, i) => (list.length - left[i]) / list.length)]} label={t.progress(4 - open)} still={still} />
      <View style={styles.stages}>
        <View accessible accessibilityLabel={`${t.mobile}: ${t.done}`} style={[styles.card, styles.slim, styles.cardDone]}>
          <View style={[styles.num, styles.numSlim, styles.numDone]}>
            <Icon name="check" size={20} color={colors.onSuccess} surface={false} />
          </View>
          <Text style={[styles.name, language !== 'en' && styles.nameIndic, styles.flex]}>{t.mobile}</Text>
          <Text style={[styles.state, styles.stateDone]}>{t.done}</Text>
        </View>
        {STAGE_IDS.map((stage, index) => (
          <StageCard
            key={stage}
            number={index + 1}
            name={t.stages[stage]}
            left={left[index]}
            next={next !== undefined && stageOf(next) === stage}
            just={just === stage}
            still={still}
            onPress={() => onOpen(stage)}
            testID={`rider-apply-stage-${stage}`}>
            {items[index].map(item => (
              <Mini key={item} item={item} mark={mark(item)} />
            ))}
          </StageCard>
        ))}
      </View>
      {/* Agents who charge riders to "join" are the common scam: say plainly that Craves never does. */}
      <View style={styles.free} testID="rider-apply-free">
        <Icon name="shield-check-outline" size={20} color={colors.successText} surface={false} />
        <Text style={styles.freeText}>{strings.account.apply.free}</Text>
      </View>
      <BottomAction label={strings.account.signOut} variant="neutral" size="compact" onPress={onSignOut} style={styles.signOut} testID="rider-sign-out" />
    </SignInFrame>
  );
}

/** Four parts: the mobile number, then each step, filling green from the left as the hub opens. */
function HubBar({parts, label, still}: {parts: number[]; label: string; still: boolean}) {
  const grow = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (!still) {
      Animated.timing(grow, {toValue: 1, duration: 600, easing: Easing.out(Easing.cubic), useNativeDriver: true}).start();
    }
  }, [still, grow]);
  return (
    <View accessible accessibilityLabel={label} style={styles.bar} testID="rider-apply-progress">
      {parts.map((part, index) => (
        // The parts are positions: the index is their identity.
        <View key={index} style={styles.track}>
          <Animated.View style={[styles.fill, {transform: [{scaleX: Animated.multiply(grow, part)}]}]} />
        </View>
      ))}
    </View>
  );
}

function StageCard({
  number,
  name,
  left,
  next,
  just,
  still,
  onPress,
  testID,
  children,
}: React.PropsWithChildren<{
  number: number;
  name: string;
  left: number;
  next: boolean;
  just: boolean;
  still: boolean;
  onPress: () => void;
  testID: string;
}>) {
  const {strings, language} = useStrings();
  const t = strings.account.apply.three;
  const done = left === 0;
  // Once per card: the first time it is the step just finished (also when the account reloads after the hub opened).
  const [celebrate, setCelebrate] = useState(false);
  const sweep = useRef(new Animated.Value(2)).current;
  const run = useRef<Animated.CompositeAnimation | null>(null);
  useEffect(() => {
    if (!just || still || run.current) {
      return;
    }
    setCelebrate(true);
    Vibration.vibrate(DONE_BUZZ);
    sweep.setValue(0);
    run.current = Animated.sequence([
      Animated.delay(120),
      Animated.timing(sweep, {toValue: 2, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true}),
    ]);
    run.current.start();
  }, [just, still, sweep]);
  useEffect(() => () => run.current?.stop(), []);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}: ${done ? t.done : next ? `${t.itemsLeft(left)}, ${t.next}` : t.itemsLeft(left)}`}
      onPress={onPress}
      style={({pressed}) => [styles.card, next && styles.cardNext, done && styles.cardDone, pressed && !still && styles.pressed]}
      testID={testID}>
      {celebrate ? (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            styles.sweep,
            {
              opacity: sweep.interpolate({inputRange: [0, 0.1, 1.4, 2], outputRange: [0, 1, 1, 0]}),
              transform: [{scaleX: sweep.interpolate({inputRange: [0, 1, 2], outputRange: [0, 1, 1]})}],
            },
          ]}
        />
      ) : null}
      <View style={[styles.num, next && !done && styles.numNext, done && styles.numDone]}>
        {done ? (
          // Mounted again when the sweep starts, so the tick pops with it.
          <Pop key={celebrate ? 'pop' : 'still'} still={!celebrate}>
            <Icon name="check" size={22} color={colors.onSuccess} surface={false} />
          </Pop>
        ) : (
          <Text style={[styles.numText, next && styles.numTextNext]}>{number}</Text>
        )}
      </View>
      <View style={styles.flex}>
        <View style={styles.row}>
          <Text style={[styles.name, language !== 'en' && styles.nameIndic, styles.shrink]}>{name}</Text>
          <Text style={[styles.state, next && !done && styles.stateNext, done && styles.stateDone]}>{done ? t.done : t.itemsLeft(left)}</Text>
        </View>
        <View style={styles.minis}>{children}</View>
      </View>
    </Pressable>
  );
}

/** One thing in a step: its picture, and a corner mark once it is done, sent back or put off. */
function Mini({item, mark}: {item: string; mark: Mark}) {
  const badge =
    mark === 'done'
      ? {style: styles.badgeDone, icon: 'check' as const, color: colors.onSuccess}
      : mark === 'back'
        ? {style: styles.badgeBack, icon: 'close' as const, color: colors.white}
        : mark === 'later'
          ? {style: styles.badgeLater, icon: 'clock-outline' as const, color: colors.onInverse}
          : null;
  return (
    <View style={styles.mini} testID={`rider-apply-mini-${item}-${mark}`}>
      <Icon name={ITEM_ICON[item] ?? 'document'} size={20} color={colors.textPrimary} surface={false} />
      {badge ? (
        <View style={[styles.badge, badge.style]}>
          <Icon name={badge.icon} size={12} color={badge.color} surface={false} />
        </View>
      ) : null}
    </View>
  );
}

const styles = themedStyles(c => ({
  flex: {flex: 1},
  shrink: {flexShrink: 1},
  bar: {flexDirection: 'row', gap: 6},
  track: {flex: 1, height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: c.border},
  fill: {width: '100%', height: '100%', borderRadius: 5, backgroundColor: c.success, transformOrigin: 'left'},
  stages: {gap: 10},
  card: {
    minHeight: 80,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
    overflow: 'hidden',
  },
  // The next step to do: a 3 dp flame-red outline and a red number.
  cardNext: {borderWidth: 3, borderColor: c.flameRed, paddingVertical: spacing.sm - 1, paddingHorizontal: 13},
  cardDone: {borderColor: c.success},
  slim: {minHeight: 56, paddingVertical: spacing.xs},
  pressed: {transform: [{scale: 0.98}]},
  sweep: {backgroundColor: c.successSoft, transformOrigin: 'left'},
  num: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numSlim: {width: 32, height: 32, borderRadius: 16},
  numNext: {borderColor: c.flameRed, backgroundColor: c.flameRed},
  numDone: {borderColor: c.success, backgroundColor: c.success},
  numText: {fontFamily: font.bold, fontSize: typography.button, color: c.textPrimary},
  numTextNext: {color: c.white},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs},
  name: {fontFamily: font.bold, fontSize: 17, lineHeight: 22, color: c.textPrimary},
  nameIndic: indicLine(17),
  state: {fontFamily: font.bold, fontSize: typography.small, color: c.textSecondary},
  stateNext: {color: c.redText},
  stateDone: {color: c.successText},
  minis: {flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 7},
  mini: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    right: -6,
    bottom: -6,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeDone: {backgroundColor: c.success},
  badgeBack: {backgroundColor: c.error},
  badgeLater: {backgroundColor: c.inverse},
  free: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  freeText: {flex: 1, fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  signOut: {alignSelf: 'center'},
}));
