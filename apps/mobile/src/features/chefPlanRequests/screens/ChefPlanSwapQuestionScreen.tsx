import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {ChefProductStackParamList} from '../../../app/navigation/types';
import {toAppApiError} from '../../../core/http/apiError';
import {
  colors,
  fontWeight,
  radius,
  spacing,
  textDefaults,
  typography,
} from '../../../design/tokens';
import {SkeletonBlock} from '../../../shared/components/Skeleton';
import {
  ChefActionButton,
  ChefCard,
  ChefScreen,
  ChefTopBar,
  EmptyState,
  StatusChip,
  useChefToast,
} from '../../chefShell/components/ui';
import {
  dayName,
  formatDeadline,
  mealSlotTitle,
} from '../../customPlans/domain/customPlanPresentation';
import {customerLine} from '../domain/chefPlanRequestPresentation';
import {useChefPlanRequestActions, useChefPlanRequestQuery} from '../query/chefPlanRequestQueries';

type Props = NativeStackScreenProps<ChefProductStackParamList, 'ChefPlanSwapQuestion'>;

function T({style, children, ...rest}: React.ComponentProps<typeof Text>) {
  return (
    <Text allowFontScaling={textDefaults.allowFontScaling} style={style} {...rest}>
      {children}
    </Text>
  );
}

export function ChefPlanSwapQuestionScreen({navigation, route}: Props) {
  const {requestId, suggestionId} = route.params;
  const query = useChefPlanRequestQuery(requestId);
  const actions = useChefPlanRequestActions(requestId);
  const toast = useChefToast();
  const [error, setError] = React.useState<string | null>(null);
  const inFlight = React.useRef(false);

  const request = query.data;
  const question = request?.swapQuestions.find(q => q.suggestionId === suggestionId);
  const meal = request?.meals.find(m => m.id === question?.mealId);
  const backToList = () => navigation.navigate('ChefPlanRequests');

  const answer = async (value: 'YES' | 'NO', done: string) => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setError(null);
    try {
      await actions.answerSwap(suggestionId, value);
      toast.show(done);
      backToList();
    } catch (e) {
      const failure = toAppApiError(e);
      if (failure.status === 409) {
        query.refetch().catch(() => undefined);
      }
      setError(failure.message);
    } finally {
      inFlight.current = false;
    }
  };

  let body: React.ReactNode;
  if (query.isLoading) {
    body = [0, 1].map(i => <SkeletonBlock borderRadius={radius.md} height={112} key={i} width="100%" />);
  } else if (!request) {
    body = (
      <EmptyState
        illustration="loadError"
        message={query.error ? toAppApiError(query.error).message : 'Please try again.'}
        title="Couldn't load this request">
        <ChefActionButton label="Try again" onPress={() => query.refetch()} />
      </EmptyState>
    );
  } else if (!question || !meal || request.bucket === 'CLOSED') {
    body = (
      <>
        <T style={styles.meta}>This swap question is closed.</T>
        <ChefActionButton label="Back to requests" onPress={backToList} />
      </>
    );
  } else {
    const from = mealSlotTitle(question.fromIsoDayOfWeek, question.fromMealSlotCode, 'long');
    const to = mealSlotTitle(question.toIsoDayOfWeek, question.toMealSlotCode, 'long');
    const fromDay = dayName(question.fromIsoDayOfWeek, 'long');
    const toDay = dayName(question.toIsoDayOfWeek, 'long');
    const dish = `${meal.itemName} × ${meal.quantity}`;
    body = (
      <>
        <T style={styles.meta}>{`${customerLine(request)} asks`}</T>
        <T accessibilityRole="header" style={styles.question}>
          {`Can you cook on ${to} instead of ${from}?`}
        </T>
        <ChefCard>
          <T style={styles.label}>{meal.status === 'WAITING_CHEF' ? 'Asked of you' : 'You accepted'}</T>
          <T style={styles.title}>{from}</T>
          <T style={styles.meta}>{dish}</T>
        </ChefCard>
        <ChefCard>
          <T style={styles.label}>New day</T>
          <T style={styles.title}>{to}</T>
          <T style={styles.meta}>{dish}</T>
        </ChefCard>
        <T style={styles.meta}>
          {`Same dish, same price, every week of the plan. If you say no, your ${fromDay} meal stays as it is. No answer in time counts as no.`}
        </T>
        {question.answerBy ? (
          <View style={styles.tag}>
            <StatusChip label={`Answer by ${formatDeadline(question.answerBy)}`} tone="cooking" />
          </View>
        ) : null}
        {error ? (
          <T accessibilityRole="alert" style={styles.error}>
            {error}
          </T>
        ) : null}
        <ChefActionButton
          busy={actions.pending}
          label={`Yes, move to ${toDay}`}
          onPress={() => answer('YES', 'Moved')}
        />
        <ChefActionButton
          disabled={actions.pending}
          label={`No, keep ${fromDay}`}
          onPress={() => answer('NO', 'Kept as it was')}
          tone="neutral"
        />
      </>
    );
  }

  return (
    <ChefScreen
      header={<ChefTopBar onBack={() => navigation.goBack()} showBell={false} title="Swap question" />}>
      <View style={styles.body}>{body}</View>
    </ChefScreen>
  );
}

const styles = StyleSheet.create({
  body: {gap: spacing.sm},
  question: {color: colors.textPrimary, fontSize: typography.button, fontWeight: fontWeight.bold},
  label: {color: colors.textSecondary, fontSize: typography.small},
  title: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  meta: {color: colors.textSecondary, fontSize: typography.small},
  tag: {alignSelf: 'flex-start'},
  error: {color: colors.error, fontSize: typography.small},
});
