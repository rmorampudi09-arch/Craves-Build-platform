import React, {useState} from 'react';
import {Alert, Animated, Easing, Linking, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import {useQueryClient} from '@tanstack/react-query';
import {Badge, Icon} from '../../../shared/components';
import {colors, font, spacing, themedStyles, typography} from '../theme';
import {riderApi} from '../api/riderApi';
import {BottomAction} from '../components/BottomAction';
import {useEntrance} from '../components/Picks';
import {ChoiceChip, ChoiceRow} from '../components/Choices';
import {RiderHeader} from '../components/RiderHeader';
import {SignInFrame, SignInTitle, signInStyles} from '../components/SignInFrame';
import {CardsSkeleton, ProblemCard} from '../components/StateCard';
import {Card, RateRow, RiderScreen} from '../components/ui';
import {formatDay} from '../domain/format';
import {offerRulesLines} from '../domain/offerRules';
import {riderMessage} from '../domain/problem';
import {openAfterGate, type RiderNav, type RiderScreenProps} from '../navigation';
import {riderKeys, useRiderMe, useTerms} from '../state/riderQueries';
import {RIDER_LANGUAGES, useStrings} from '../strings/StringsProvider';

/** Switches the whole app's language; each label is in its own script. 40 dp to see, 48 dp to touch. */
export function LanguageChips() {
  const {strings, language, setLanguage} = useStrings();
  if (RIDER_LANGUAGES.length < 2) {
    return null;
  }
  return (
    <ChoiceRow label={strings.terms.language}>
      {RIDER_LANGUAGES.map(code => (
        <ChoiceChip
          key={code}
          label={strings.languages[code]}
          selected={code === language}
          onPress={() => setLanguage(code)}
          testID={`rider-language-${code}`}
        />
      ))}
    </ChoiceRow>
  );
}

function CardTitle({children}: {children: string}) {
  return (
    <Text accessibilityRole="header" style={styles.cardTitle}>
      {children}
    </Text>
  );
}

/**
 * The published terms (03-Terms.png). The rider accepts exactly the version on screen. The first terms ever come right
 * after approval (prototype v15 "Approved"): "You're approved", then Read pay terms or Accept and start.
 */
export function TermsScreen({route}: RiderScreenProps<'Terms'>) {
  const {strings, language} = useStrings();
  const t = strings.terms;
  const three = strings.account.apply.three;
  const queryClient = useQueryClient();
  const navigation = useNavigation<RiderNav>();
  const terms = useTerms();
  const me = useRiderMe();
  const accepting = route.params.mode === 'accept';
  const firstTime = accepting && Boolean(me.data) && !me.data?.acceptedTermsVersion;
  // The first time, the terms open from the approved screen.
  const [reading, setReading] = useState(false);
  // Read from Profile: the way back is on screen too (accepting, the terms are the only screen there is).
  const header = <RiderHeader title={t.title} back={!accepting} />;

  async function accept() {
    if (!terms.data) {
      return;
    }
    try {
      // The server refuses if the terms changed meanwhile.
      await riderApi.acceptTerms(terms.data.version);
      // The first terms let the rider in: phone setup opens next, not Home (changed terms just go back to work).
      if (!me.data?.acceptedTermsVersion) {
        openAfterGate('PhoneSetup');
      }
      await queryClient.invalidateQueries({queryKey: riderKeys.me});
    } catch (error) {
      Alert.alert(riderMessage(error, strings, language));
      await queryClient.invalidateQueries({queryKey: riderKeys.terms});
    }
  }

  if (firstTime && !reading) {
    return (
      <SignInFrame
        supportPhone={me.data?.supportPhone}
        footer={
          <>
            <BottomAction label={three.readTerms} variant="outline" onPress={() => setReading(true)} testID="rider-terms-read" />
            <BottomAction label={three.acceptStart} onPress={accept} disabled={!terms.data} testID="rider-terms-accept" />
          </>
        }
        testID="rider-terms-approved">
        <View style={styles.hero}>
          <ApprovedMark />
          <SignInTitle style={styles.center}>{strings.account.apply.stepApproved}</SignInTitle>
          <Text style={[signInStyles.sub, styles.center]}>{three.approvedSub}</Text>
        </View>
        {terms.isError ? <ProblemCard error={terms.error} onRetry={() => terms.refetch()} testID="rider-terms-problem" /> : null}
      </SignInFrame>
    );
  }

  if (!terms.data) {
    return (
      <RiderScreen header={header} testID="rider-terms">
        <LanguageChips />
        {terms.isError ? (
          <ProblemCard error={terms.error} onRetry={() => terms.refetch()} testID="rider-terms-problem" />
        ) : (
          <CardsSkeleton cards={3} testID="rider-terms-loading" />
        )}
      </RiderScreen>
    );
  }
  const {version, effectiveFrom, summaryOfChanges, rateCardLines, grievanceLines, fullTextUrl, draft, upcoming, offerRules} = terms.data;
  const rulesNow = offerRules ? offerRulesLines(offerRules, t) : [];
  // The rules then, only when a rider would read something different.
  const rulesThen = upcoming?.offerRules ? offerRulesLines(upcoming.offerRules, t) : [];
  const rulesChange = rulesThen.length > 0 && rulesThen.join('\n') !== rulesNow.join('\n');
  // Someone who accepted an older version sees what changed; a first acceptance reads the whole card.
  const changed = accepting && Boolean(me.data?.acceptedTermsVersion) && summaryOfChanges.length > 0;

  const readFull = fullTextUrl ? (
    <BottomAction
      label={t.fullText}
      variant="outline"
      onPress={() => Linking.openURL(fullTextUrl).catch(() => undefined)}
      testID="rider-terms-full"
    />
  ) : null;

  return (
    <RiderScreen
      header={header}
      testID="rider-terms"
      footer={
        accepting ? (
          <>
            <BottomAction label={firstTime ? three.acceptStart : t.accept} onPress={accept} testID="rider-terms-accept" />
            {readFull}
          </>
        ) : (
          readFull
        )
      }>
      <LanguageChips />
      <View style={styles.meta}>
        <Text style={styles.small}>{t.version(version, formatDay(effectiveFrom))}</Text>
        <Text style={styles.body}>{t.changesAhead}</Text>
        {draft ? <Badge label={t.draft} tone="warning" style={styles.badge} testID="rider-terms-draft" /> : null}
      </View>
      {changed ? (
        <Card>
          <CardTitle>{t.whatChanged}</CardTitle>
          {summaryOfChanges.map((line, index) => (
            <Text key={`${index}-${line}`} style={styles.body}>
              {line}
            </Text>
          ))}
        </Card>
      ) : null}
      <Card>
        <CardTitle>{t.rateCard}</CardTitle>
        {rateCardLines.map((line, index) => (
          <RateRow key={`${index}-${line.label}`} label={line.label} value={line.value} divider={index > 0} />
        ))}
        <Text style={[styles.small, styles.footnote]}>{t.notice}</Text>
      </Card>
      {rulesNow.length > 0 ? (
        <Card>
          <CardTitle>{t.rulesTitle}</CardTitle>
          {rulesNow.map(line => (
            <Text key={line} style={styles.body}>
              {line}
            </Text>
          ))}
        </Card>
      ) : null}
      {upcoming ? (
        <Card>
          <CardTitle>{t.upcomingTitle(formatDay(upcoming.effectiveFrom))}</CardTitle>
          {upcoming.summaryOfChanges.map((line, index) => (
            <Text key={`${index}-${line}`} style={styles.body}>
              {line}
            </Text>
          ))}
          {upcoming.rateCardLines.map((line, index) => (
            <RateRow key={`${index}-${line.label}`} label={line.label} value={line.value} divider={index > 0} />
          ))}
          {rulesChange ? (
            <View style={styles.rulesThen} testID="rider-terms-rules-then">
              <Text style={styles.subTitle}>{t.rulesThen}</Text>
              {rulesThen.map(line => (
                <Text key={line} style={styles.body}>
                  {line}
                </Text>
              ))}
            </View>
          ) : null}
        </Card>
      ) : null}
      <Card>
        <CardTitle>{t.howPaidTitle}</CardTitle>
        <Text style={styles.body}>{t.seePay}</Text>
        <Text style={styles.body}>{t.howPaid}</Text>
        <Text style={styles.body}>{t.noFees}</Text>
        <Text style={styles.body}>{t.coverAndAccount}</Text>
        <BottomAction label={t.rulesLink} variant="outline" size="compact" onPress={() => navigation.navigate('Rules')} testID="rider-terms-rules" />
      </Card>
      <Card>
        <CardTitle>{t.grievance}</CardTitle>
        {grievanceLines.map((line, index) => (
          <RateRow key={`${index}-${line.label}`} label={line.label} value={line.value} />
        ))}
      </Card>
    </RiderScreen>
  );
}

/** A flame-red circle that grows in with a white tick, once; still when the phone asks for less motion. */
function ApprovedMark() {
  const shown = useEntrance(value =>
    Animated.timing(value, {toValue: 1, duration: 320, easing: Easing.bezier(0.3, 1.25, 0.5, 1), useNativeDriver: true}),
  );
  const scale = shown.interpolate({inputRange: [0, 1], outputRange: [0.6, 1]});
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.mark, {opacity: shown, transform: [{scale}]}]}
      testID="rider-approved-mark">
      <Icon name="check" size={46} color={colors.white} surface={false} />
    </Animated.View>
  );
}

const styles = themedStyles(c => ({
  hero: {alignItems: 'center', gap: spacing.sm, paddingTop: 30},
  center: {textAlign: 'center'},
  mark: {width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: c.flameRed},
  meta: {gap: spacing.xs, alignItems: 'flex-start'},
  badge: {minHeight: 24, paddingHorizontal: 10, paddingVertical: 2},
  cardTitle: {fontSize: typography.heading, fontFamily: font.bold, color: c.textPrimary},
  body: {fontFamily: font.regular, fontSize: typography.body, color: c.textPrimary},
  small: {fontFamily: font.regular, fontSize: typography.small, color: c.textSecondary},
  footnote: {marginTop: spacing.xs},
  rulesThen: {gap: spacing.xs, marginTop: spacing.sm},
  subTitle: {fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary},
}));
