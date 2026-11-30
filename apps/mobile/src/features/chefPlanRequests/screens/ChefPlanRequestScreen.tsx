import React from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {ChefProductStackParamList} from '../../../app/navigation/types';
import {toAppApiError} from '../../../core/http/apiError';
import {
  borderWidth,
  colors,
  fontWeight,
  radius,
  spacing,
  textDefaults,
  touchTarget,
  typography,
} from '../../../design/tokens';
import {SkeletonBlock} from '../../../shared/components/Skeleton';
import {getChefMenuPrimaryImageUrl} from '../../chefMenu/domain/chefMenuPresentation';
import {useChefMenuModel} from '../../chefMenu/state/useChefMenuModel';
import {
  ChefActionButton,
  ChefCard,
  ChefScreen,
  ChefTopBar,
  ConfirmDialog,
  EmptyState,
  StatusChip,
  useChefToast,
} from '../../chefShell/components/ui';
import {formatPlanPrice} from '../../customerSubscription/domain/mealPlanPresentation';
import type {PlanRequestMeal} from '../../customPlans/api/customPlanApi';
import {
  formatDeadline,
  lengthLabel,
  mealSlotTitle,
  timeLeft,
} from '../../customPlans/domain/customPlanPresentation';
import type {ChefSuggestionInput} from '../api/chefPlanRequestApi';
import {SuggestChangeSheet} from '../components/SuggestChangeSheet';
import {chefMealBadge, customerLine} from '../domain/chefPlanRequestPresentation';
import {useChefPlanRequestActions, useChefPlanRequestQuery} from '../query/chefPlanRequestQueries';

type Props = NativeStackScreenProps<ChefProductStackParamList, 'ChefPlanRequest'>;

const INFO =
  "Other chefs cook this customer's other days. The plan starts only when every chef accepts and the customer pays. If you reject, the customer can pick another chef once, or the whole plan ends. No answer in time counts as reject.";

function T({style, children, ...rest}: React.ComponentProps<typeof Text>) {
  return (
    <Text allowFontScaling={textDefaults.allowFontScaling} style={style} {...rest}>
      {children}
    </Text>
  );
}

export function ChefPlanRequestScreen({navigation, route}: Props) {
  const {requestId} = route.params;
  const query = useChefPlanRequestQuery(requestId);
  const actions = useChefPlanRequestActions(requestId);
  const menu = useChefMenuModel();
  const toast = useChefToast();
  const [error, setError] = React.useState<string | null>(null);
  const [rejecting, setRejecting] = React.useState<string | null>(null);
  const [suggesting, setSuggesting] = React.useState<string | null>(null);
  // The server refuses a second suggestion for a meal; we only learn that from the 409.
  // One answer at a time: a second press lands before the re-render that disables the buttons.
  const answering = React.useRef(false);
  const [usedSuggestion, setUsedSuggestion] = React.useState<readonly string[]>([]);

  const request = query.data;
  const photos = React.useMemo(
    () => new Map(menu.items.map(item => [item.id, getChefMenuPrimaryImageUrl(item)])),
    [menu.items],
  );

  const refused = (mealId: string, e: unknown) => {
    const failure = toAppApiError(e);
    if (failure.status === 409) {
      query.refetch().catch(() => undefined);
    }
    if (failure.code === 'SUGGESTION_ALREADY_USED') {
      setUsedSuggestion(ids => [...ids, mealId]);
    }
    return failure;
  };

  const answer = async (mealId: string, run: () => Promise<void>, done: string) => {
    if (answering.current) {
      return;
    }
    answering.current = true;
    setError(null);
    try {
      await run();
      toast.show(done);
    } catch (e) {
      const message = refused(mealId, e).message;
      setError(message);
      toast.show(message);
    } finally {
      answering.current = false;
    }
  };

  const reject = async () => {
    const mealId = rejecting;
    setRejecting(null);
    if (mealId) {
      await answer(mealId, () => actions.reject(mealId), 'Rejected');
    }
  };

  const suggest = async (mealId: string, input: ChefSuggestionInput) => {
    try {
      await actions.suggest(mealId, input);
    } catch (e) {
      throw refused(mealId, e);
    }
    setError(null);
    setSuggesting(null);
    toast.show('Suggestion sent');
  };

  const suggestingMeal = request?.meals.find(m => m.id === suggesting);

  const mealCard = (meal: PlanRequestMeal) => {
    const photo = photos.get(meal.menuItemId);
    const badge = chefMealBadge(meal, Date.now());
    const title = mealSlotTitle(meal.isoDayOfWeek, meal.mealSlotCode, 'long');
    const open = meal.status === 'WAITING_CHEF' && request?.bucket !== 'CLOSED';
    return (
      <ChefCard key={meal.id}>
        <View style={styles.mealTop}>
          {photo ? (
            <Image accessibilityIgnoresInvertColors source={{uri: photo}} style={styles.photo} />
          ) : (
            <View style={styles.photo} />
          )}
          <View style={styles.grow}>
            <T style={styles.mealTitle}>{title}</T>
            <T style={styles.meta}>{`${meal.itemName} × ${meal.quantity}`}</T>
          </View>
          <T style={styles.price}>
            {formatPlanPrice(Number(meal.unitPrice) * meal.quantity, 'INR')}
          </T>
        </View>
        {badge ? (
          <View style={styles.chip}>
            <StatusChip
              label={badge.label}
              tone={badge.tone === 'success' ? 'ready' : badge.tone === 'error' ? 'cancelled' : 'info'}
            />
          </View>
        ) : null}
        {open ? (
          <View style={styles.buttons}>
            <ChefActionButton
              accessibilityLabel={`Accept ${title}`}
              busy={actions.pending}
              compact
              label="Accept"
              onPress={() => answer(meal.id, () => actions.accept(meal.id), 'Accepted')}
              style={styles.grow}
            />
            {usedSuggestion.includes(meal.id) ? null : (
              <ChefActionButton
                accessibilityLabel={`Suggest a change for ${title}`}
                compact
                disabled={actions.pending}
                label="Suggest"
                onPress={() => setSuggesting(meal.id)}
                style={styles.grow}
                tone="neutral"
              />
            )}
            <Pressable
              accessibilityLabel={`Reject ${title}`}
              accessibilityRole="button"
              accessibilityState={{disabled: actions.pending}}
              disabled={actions.pending}
              onPress={() => setRejecting(meal.id)}
              style={[styles.reject, styles.grow]}>
              <T style={styles.rejectText}>Reject</T>
            </Pressable>
          </View>
        ) : null}
      </ChefCard>
    );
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
  } else {
    const closed = request.bucket === 'CLOSED';
    body = (
      <>
        <ChefCard>
          <View style={styles.infoRow}>
            <T style={styles.label}>Customer</T>
            <T style={styles.value}>{customerLine(request)}</T>
          </View>
          <View style={styles.infoRow}>
            <T style={styles.label}>Length</T>
            <View style={styles.valueBox}>
              <T style={styles.value}>{lengthLabel(request.billingPeriod)}</T>
              <T style={styles.meta}>Starts within a week after every chef accepts</T>
            </View>
          </View>
          {request.answerBy && request.bucket === 'TO_ANSWER' ? (
            <View style={styles.infoRow}>
              <T style={styles.label}>Answer by</T>
              <View style={styles.valueBox}>
                <T style={styles.value}>{formatDeadline(request.answerBy)}</T>
                <View style={styles.chip}>
                  <StatusChip label={timeLeft(request.answerBy, Date.now())} tone="cooking" />
                </View>
              </View>
            </View>
          ) : null}
        </ChefCard>
        {closed ? <T style={styles.meta}>This request is closed.</T> : null}
        {error ? (
          <T accessibilityRole="alert" style={styles.error}>
            {error}
          </T>
        ) : null}
        <T accessibilityRole="header" style={styles.section}>
          Your meals each week
        </T>
        {request.meals.map(mealCard)}
        {request.swapQuestions.map(q => (
          <ChefCard key={q.suggestionId}>
            <T style={styles.mealTitle}>Swap question</T>
            {closed ? null : (
              <ChefActionButton
                label="Answer"
                onPress={() =>
                  navigation.navigate('ChefPlanSwapQuestion', {
                    requestId,
                    suggestionId: q.suggestionId,
                  })
                }
                style={styles.answer}
              />
            )}
          </ChefCard>
        ))}
        <ChefCard>
          <View style={styles.infoRow}>
            <T style={styles.label}>Your meals per week</T>
            <T style={styles.value}>{formatPlanPrice(request.weeklyAmount, 'INR')}</T>
          </View>
          <View style={styles.infoRow}>
            <T style={styles.label}>{lengthLabel(request.billingPeriod)}</T>
            <T style={styles.value}>{formatPlanPrice(request.totalAmount, 'INR')}</T>
          </View>
        </ChefCard>
        <T style={styles.meta}>{INFO}</T>
      </>
    );
  }

  return (
    <ChefScreen
      header={<ChefTopBar onBack={() => navigation.goBack()} showBell={false} title="Plan request" />}>
      <View style={styles.body}>{body}</View>
      <ConfirmDialog
        busy={actions.pending}
        cancelLabel="Keep"
        confirmLabel="Reject"
        message="The customer can pick another chef once. If they do not, their whole plan ends."
        onCancel={() => setRejecting(null)}
        onConfirm={reject}
        title="Reject this meal?"
        tone="danger"
        visible={rejecting !== null}
      />
      {suggestingMeal ? (
        <SuggestChangeSheet
          dishes={menu.items.filter(i => i.available && i.id !== suggestingMeal.menuItemId)}
          meal={suggestingMeal}
          onClose={() => setSuggesting(null)}
          onSend={input => suggest(suggestingMeal.id, input)}
          requestId={requestId}
          visible
        />
      ) : null}
    </ChefScreen>
  );
}

const styles = StyleSheet.create({
  body: {gap: spacing.sm},
  grow: {flex: 1},
  section: {color: colors.textPrimary, fontSize: typography.button, fontWeight: fontWeight.bold},
  infoRow: {flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: spacing.xxs},
  label: {color: colors.textSecondary, fontSize: typography.small},
  value: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold, textAlign: 'right'},
  valueBox: {flex: 1, alignItems: 'flex-end'},
  meta: {color: colors.textSecondary, fontSize: typography.small},
  chip: {alignSelf: 'flex-start', marginTop: spacing.xs},
  error: {color: colors.error, fontSize: typography.small},
  mealTop: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  photo: {width: 56, height: 56, borderRadius: radius.md, backgroundColor: colors.surfaceMuted},
  mealTitle: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  price: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  buttons: {flexDirection: 'row', gap: spacing.xs, marginTop: spacing.sm},
  answer: {marginTop: spacing.sm},
  reject: {
    minHeight: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: borderWidth.focus,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  rejectText: {color: colors.flameRedAccessible, fontSize: typography.button, fontWeight: fontWeight.semibold},
});
