import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Linking, Pressable, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import {Icon} from '../../../shared/components';
import {colors, font, iconSize, spacing, themedStyles, typography} from '../theme';
import {motionDuration} from '../../../design/motion';
import {useReducedMotionPreference} from '../../../design/reducedMotion';
import {BottomAction} from '../components/BottomAction';
import {RiderHeader} from '../components/RiderHeader';
import {CardsSkeleton, StateCard} from '../components/StateCard';
import {Card, HeroCard, RiderScreen} from '../components/ui';
import {formatDay, formatRupees} from '../domain/format';
import type {RiderNav} from '../navigation';
import {useEarnings, useRiderMe} from '../state/riderQueries';
import {useStrings} from '../strings/StringsProvider';
import {LoadFailed} from './TripDetailScreen';

const openUrl = (url: string) => Linking.openURL(url).catch(() => undefined);

/**
 * One question, as a v15 list row: the words, then a chevron that turns down as the answer fades in (opacity and
 * transform only, native driver, reduce motion honoured).
 */
function Question({q, a, expanded, onToggle, divider}: {q: string; a: string; expanded: boolean; onToggle: () => void; divider: boolean}) {
  const reduceMotion = useReducedMotionPreference();
  const progress = useRef(new Animated.Value(expanded ? 1 : 0)).current;

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(expanded ? 1 : 0);
      return;
    }
    Animated.timing(progress, {
      toValue: expanded ? 1 : 0,
      duration: motionDuration.selection,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [expanded, reduceMotion, progress]);

  const rotate = progress.interpolate({inputRange: [0, 1], outputRange: ['0deg', '90deg']});
  return (
    <View style={divider && styles.divider}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{expanded}}
        onPress={onToggle}
        style={({pressed}) => [styles.row, pressed && styles.pressed]}>
        <Text style={styles.label}>{q}</Text>
        <Animated.View style={{transform: [{rotate}]}}>
          <Icon name="chevron-right" size={iconSize.lg} color={colors.textSecondary} surface={false} />
        </Animated.View>
      </Pressable>
      {expanded ? <Animated.Text style={[styles.answer, {opacity: progress}]}>{a}</Animated.Text> : null}
    </View>
  );
}

export function HelpScreen() {
  const {strings} = useStrings();
  const h = strings.help;
  const e = strings.earnings;
  const navigation = useNavigation<RiderNav>();
  const me = useRiderMe().data;
  const recent = useEarnings('week');
  const trips = recent.data?.pages[0]?.trips.slice(0, 3) ?? [];
  // The first answer starts open, as designed; -1 closes them all.
  const [expanded, setExpanded] = useState(0);

  return (
    <RiderScreen plain header={<RiderHeader title={h.title} back />} testID="rider-help">
      <HeroCard style={styles.talk}>
        <Text accessibilityRole="header" style={styles.heading}>
          {h.talkTitle}
        </Text>
        <Text style={styles.note}>{h.talkBody}</Text>
        {me?.supportPhone ? (
          <BottomAction
            label={h.callSupport}
            leftIcon="phone-outline"
            onPress={() => openUrl(`tel:${me.supportPhone}`)}
            style={styles.call}
            testID="rider-help-call"
          />
        ) : null}
        <Text style={[styles.note, styles.center]}>{h.hours}</Text>
      </HeroCard>
      <Text accessibilityRole="header" style={styles.section}>
        {h.faqTitle}
      </Text>
      <Card style={styles.list}>
        {h.faqs.map((faq, index) => (
          <Question
            key={faq.q}
            q={faq.q}
            a={faq.a}
            expanded={expanded === index}
            onToggle={() => setExpanded(expanded === index ? -1 : index)}
            divider={index > 0}
          />
        ))}
      </Card>
      <Text accessibilityRole="header" style={styles.section}>
        {h.reportTitle}
      </Text>
      {recent.isLoading ? (
        <CardsSkeleton cards={1} testID="rider-help-loading" />
      ) : recent.isError ? (
        <LoadFailed error={recent.error} onRetry={recent.refetch} />
      ) : trips.length ? (
        <Card style={styles.list}>
          {trips.map((trip, index) => {
            const label = h.tripRow(formatDay(trip.completedAt), e.route(trip.kitchenArea, trip.customerLocality));
            const amount = formatRupees(trip.amountPaise);
            return (
              <Pressable
                key={trip.tripId}
                accessibilityRole="button"
                accessibilityLabel={`${label}, ${amount}`}
                accessibilityHint={e.report}
                onPress={() => navigation.navigate('TripDetail', {tripId: trip.tripId})}
                style={({pressed}) => [styles.row, index > 0 && styles.divider, pressed && styles.pressed]}
                testID={`rider-help-trip-${trip.tripId}`}>
                <Text style={styles.label}>{label}</Text>
                <Text style={styles.amount}>{amount}</Text>
                <Icon name="chevron-right" size={iconSize.lg} color={colors.textSecondary} surface={false} />
              </Pressable>
            );
          })}
        </Card>
      ) : (
        <StateCard icon="inbox-outline" title={h.noTrips} body={h.noTripsHint} testID="rider-help-no-trips" />
      )}
    </RiderScreen>
  );
}

const styles = themedStyles(c => ({
  talk: {gap: spacing.sm},
  heading: {fontSize: typography.heading, fontFamily: font.bold, color: c.textPrimary},
  // Section names as Profile draws them: small, bold and quiet, right above their list.
  section: {marginTop: spacing.xs, marginBottom: -spacing.xs, fontSize: typography.small, fontFamily: font.bold, color: c.textSecondary},
  note: {fontFamily: font.regular, fontSize: typography.body, color: c.textSecondary},
  center: {textAlign: 'center'},
  call: {marginTop: spacing.xxs},
  // Rows as Profile's lists draw them: 56 dp, 14 dp in, a 1.5 dp line between.
  list: {padding: 0, gap: 0, overflow: 'hidden'},
  divider: {borderTopWidth: 1.5, borderTopColor: c.border},
  pressed: {backgroundColor: c.muted},
  row: {minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: 14, paddingVertical: 10},
  label: {flex: 1, fontFamily: font.semibold, fontSize: 15, color: c.textPrimary},
  answer: {fontFamily: font.regular, paddingHorizontal: 14, paddingBottom: 14, fontSize: typography.body, color: c.textSecondary},
  amount: {fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary, fontVariant: ['tabular-nums']},
}));
