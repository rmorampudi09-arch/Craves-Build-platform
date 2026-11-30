import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useNavigation, type NavigationProp} from '@react-navigation/native';
import type {ChefProductStackParamList} from '../../../app/navigation/types';
import {toAppApiError} from '../../../core/http/apiError';
import {colors, fontWeight, radius, spacing, textDefaults, typography} from '../../../design/tokens';
import {SkeletonBlock} from '../../../shared/components/Skeleton';
import {
  ChefActionButton,
  ChefCard,
  ChefScreen,
  ChefTopBar,
  EmptyState,
  StatusChip,
} from '../../chefShell/components/ui';
import {formatPlanPrice} from '../../customerSubscription/domain/mealPlanPresentation';
import {lengthLabel, timeLeft} from '../../customPlans/domain/customPlanPresentation';
import type {ChefPlanRequest} from '../api/chefPlanRequestApi';
import {chefRequestSubtitle, customerLine, groupRequests} from '../domain/chefPlanRequestPresentation';
import {useChefPlanRequestsQuery} from '../query/chefPlanRequestQueries';

type Nav = NavigationProp<ChefProductStackParamList>;

/** A to-answer request whose only open item is a swap question: the id of the first question. */
function swapOnlySuggestionId(request: ChefPlanRequest): string | null {
  if (request.bucket !== 'TO_ANSWER' || request.meals.some(m => m.status === 'WAITING_CHEF')) {
    return null;
  }
  return request.swapQuestions[0]?.suggestionId ?? null;
}

export function ChefPlanRequestsScreen() {
  const navigation = useNavigation<Nav>();
  const query = useChefPlanRequestsQuery({poll: true});
  const requests = React.useMemo(() => query.data ?? [], [query.data]);
  const groups = groupRequests(requests);
  const now = Date.now();

  const open = (request: ChefPlanRequest) => {
    const suggestionId = swapOnlySuggestionId(request);
    if (suggestionId) {
      navigation.navigate('ChefPlanSwapQuestion', {requestId: request.requestId, suggestionId});
    } else {
      navigation.navigate('ChefPlanRequest', {requestId: request.requestId});
    }
  };

  const card = (request: ChefPlanRequest) => {
    const swap = swapOnlySuggestionId(request) !== null;
    return (
      <ChefCard
        accessibilityLabel={[
          customerLine(request),
          lengthLabel(request.billingPeriod),
          request.bucket === 'TO_ANSWER' && request.answerBy ? timeLeft(request.answerBy, now) : null,
          `${formatPlanPrice(request.weeklyAmount, 'INR')} per week`,
        ]
          .filter(Boolean)
          .join(', ')}
        key={request.requestId}
        onPress={() => open(request)}>
        <View style={styles.cardTop}>
          <Text allowFontScaling={textDefaults.allowFontScaling} numberOfLines={2} style={styles.name}>
            {customerLine(request)}
          </Text>
          {request.bucket === 'TO_ANSWER' && request.answerBy ? (
            <StatusChip label={timeLeft(request.answerBy, now)} tone="cooking" />
          ) : null}
        </View>
        <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.meta}>
          {lengthLabel(request.billingPeriod)}
        </Text>
        {request.bucket === 'TO_ANSWER' ? (
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.meta}>
            {swap ? 'Swap question' : chefRequestSubtitle(request)}
          </Text>
        ) : (
          <>
            <View style={styles.chip}>
              {request.bucket === 'WAITING_OTHERS' ? (
                <StatusChip label="You accepted" tone="ready" />
              ) : (
                <StatusChip label="Ended" tone="done" />
              )}
            </View>
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.meta}>
              {request.bucket === 'WAITING_OTHERS'
                ? 'Waiting for other chefs and payment. Nothing to cook yet.'
                : 'This request is closed.'}
            </Text>
          </>
        )}
        <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.price}>
          {`${formatPlanPrice(request.weeklyAmount, 'INR')} per week`}
        </Text>
      </ChefCard>
    );
  };

  const section = (title: string, rows: ChefPlanRequest[]) =>
    rows.length === 0 ? null : (
      <View key={title} style={styles.section}>
        <Text accessibilityRole="header" allowFontScaling={textDefaults.allowFontScaling} style={styles.sectionTitle}>
          {title}
        </Text>
        {rows.map(card)}
      </View>
    );

  let body: React.ReactNode;
  if (query.isLoading) {
    body = [0, 1, 2].map(i => <SkeletonBlock borderRadius={radius.md} height={112} key={i} width="100%" />);
  } else if (query.isError && requests.length === 0) {
    body = (
      <EmptyState illustration="loadError" message={toAppApiError(query.error).message} title="Couldn't load plan requests">
        <ChefActionButton label="Try again" onPress={() => query.refetch()} />
      </EmptyState>
    );
  } else if (requests.length === 0) {
    body = (
      <EmptyState
        illustration="chefMealPlans"
        message="When a customer asks you to cook on their days, it shows here."
        title="No plan requests yet"
      />
    );
  } else {
    body = [
      section('Needs your answer', groups.toAnswer),
      section('Waiting for others', groups.waiting),
      section('Closed', groups.closed),
    ];
  }

  return (
    <ChefScreen
      header={<ChefTopBar onBack={() => navigation.goBack()} showBell={false} title="Plan requests" />}
      onRefresh={() => {
        query.refetch().catch(() => undefined);
      }}
      refreshing={query.isRefetching && !query.isLoading}>
      <View style={styles.body}>{body}</View>
    </ChefScreen>
  );
}

const styles = StyleSheet.create({
  body: {gap: spacing.md},
  section: {gap: spacing.sm},
  sectionTitle: {color: colors.textPrimary, fontSize: typography.button, fontWeight: fontWeight.bold},
  cardTop: {flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.xs},
  name: {flex: 1, color: colors.textPrimary, fontSize: typography.button, fontWeight: fontWeight.bold},
  meta: {marginTop: spacing.xxs, color: colors.textSecondary, fontSize: typography.small},
  chip: {alignSelf: 'flex-start', marginTop: spacing.xs},
  price: {marginTop: spacing.xs, color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
});
