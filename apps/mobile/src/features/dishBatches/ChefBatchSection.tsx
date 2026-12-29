import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {toAppApiError} from '../../core/http/apiError';
import {borderWidth, colors, fontWeight, radius, spacing, textDefaults, touchTarget, typography} from '../../design/tokens';
import {RecoverableErrorBanner} from '../../shared/components/LifecycleStates';
import {FieldError, FormField, GroupLabel, OptionChip} from '../chefMenu/components/DishFormField';
import {ChefActionButton, ChefSheet, ConfirmDialog, useChefToast} from '../chefShell/components/ui';
import {PORTIONS_MAX, batchClock, dishBatchesApi, indiaDate, indiaMoment, type ChefBatch} from './dishBatches';

const MINUTE = 60_000;
const HALF_HOUR = 30 * MINUTE;

/** The half hours left today in India, the first at least `after` ms away. */
export function batchTimes(now: number, after = 0): string[] {
  const last = Date.parse(indiaMoment(indiaDate(now), 24 * 60)) - HALF_HOUR;
  const times: string[] = [];
  for (let time = Math.ceil((now + Math.max(after, MINUTE)) / HALF_HOUR) * HALF_HOUR; time <= last; time += HALF_HOUR) {
    times.push(new Date(time).toISOString());
  }
  return times;
}

/** What is wrong with a batch about to be published, or null. */
export function batchProblem(portions: string, orderBy: string | null, readyAt: string | null): string | null {
  const count = Number(portions);
  if (!/^\d+$/.test(portions.trim()) || count < 1 || count > PORTIONS_MAX) {
    return `Enter how many portions you will cook, 1 to ${PORTIONS_MAX}.`;
  }
  if (!readyAt) {
    return 'Pick when it will be ready.';
  }
  if (!orderBy) {
    return 'Pick until when customers can order.';
  }
  return orderBy > readyAt ? 'Orders must stop before the food is ready.' : null;
}

function PublishSheet({menuItemId, onClose, onDone}: {menuItemId: string; onClose: () => void; onDone: () => void}) {
  const [now] = React.useState(Date.now);
  const times = React.useMemo(() => batchTimes(now), [now]);
  const [portions, setPortions] = React.useState('');
  const [readyAt, setReadyAt] = React.useState<string | null>(null);
  const [orderBy, setOrderBy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const publish = async () => {
    const problem = batchProblem(portions, orderBy, readyAt);
    if (problem || !orderBy || !readyAt) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await dishBatchesApi.publish({menuItemId, portions: Number(portions), serviceDate: indiaDate(now), orderCutoff: orderBy, readyAt});
      onDone();
    } catch (cause) {
      setError(toAppApiError(cause).message);
      setBusy(false);
    }
  };
  const chips = (label: string, shown: string[], value: string | null, pick: (time: string) => void) => (
    <View style={styles.group}>
      <GroupLabel label={label} />
      <View style={styles.chips}>
        {shown.map(time => (
          <OptionChip
            accessibilityLabel={`${label} ${batchClock(time)}`}
            disabled={busy}
            key={time}
            label={batchClock(time)}
            onPress={() => {
              setError(null);
              pick(time);
            }}
            selected={time === value}
          />
        ))}
      </View>
    </View>
  );

  return (
    <ChefSheet
      footer={
        <View style={styles.group}>
          {error ? <FieldError message={error} /> : null}
          {times.length ? (
            <ChefActionButton
              busy={busy}
              label="Publish batch"
              onPress={() => {
                publish().catch(() => undefined);
              }}
            />
          ) : null}
        </View>
      }
      onClose={onClose}
      title="Small batch for today"
      visible>
      {times.length ? (
        <>
          <FormField
            editable={!busy}
            keyboardType="number-pad"
            label="Portions"
            maxLength={4}
            onChangeText={text => {
              setError(null);
              setPortions(text);
            }}
            placeholder="20"
            value={portions}
          />
          {chips('Ready at', times, readyAt, setReadyAt)}
          {chips('Order by', readyAt ? times.filter(time => time <= readyAt) : times, orderBy, setOrderBy)}
        </>
      ) : (
        <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.hint}>
          Today is almost over. Publish a batch tomorrow.
        </Text>
      )}
    </ChefSheet>
  );
}

/** "Small batch today" on a saved dish: publish a number of portions with a ready time, and close it. */
export function ChefBatchSection({menuItemId, disabled}: {menuItemId: string; disabled: boolean}) {
  const on = useAdvancedFeature('kitchen-capacity');
  const toast = useChefToast();
  const [batches, setBatches] = React.useState<ChefBatch[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [closing, setClosing] = React.useState<ChefBatch | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const found = await dishBatchesApi.chefToday();
      setBatches(found.filter(batch => batch.menuItemId === menuItemId));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [menuItemId]);
  React.useEffect(() => {
    if (on) {
      load().catch(() => undefined);
    }
  }, [load, on]);

  if (!on || (!batches && !failed)) {
    return null;
  }

  const close = async () => {
    if (!closing) {
      return;
    }
    setBusy(true);
    try {
      await dishBatchesApi.close(closing);
      toast.show('Batch closed');
    } catch (cause) {
      toast.show(toAppApiError(cause).message);
    }
    // The list is read again either way: a refusal often means the batch changed on another phone.
    await load();
    setBusy(false);
    setClosing(null);
  };

  return (
    <>
      <View style={styles.heading}>
        <Text accessibilityRole="header" allowFontScaling={textDefaults.allowFontScaling} style={styles.title}>
          Small batch today
        </Text>
        <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.hint}>
          Cooking a set number? Customers see how many portions are left and when they are ready.
        </Text>
      </View>
      {failed ? (
        <RecoverableErrorBanner
          message="We couldn’t load today’s batches."
          onRetry={() => {
            load().catch(() => undefined);
          }}
        />
      ) : null}
      {batches?.map(batch => {
        const open = batch.status === 'OPEN';
        return (
          <View key={batch.id} style={styles.card}>
            <View style={styles.copy}>
              <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.name}>
                {`${batch.remaining} of ${batch.portions} left${batch.readyAt ? `, ready ${batchClock(batch.readyAt)}` : ''}`}
              </Text>
              <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.hint}>
                {open ? (batch.orderCutoff ? `Order by ${batchClock(batch.orderCutoff)}` : 'Open for orders') : 'Closed'}
              </Text>
            </View>
            {open ? (
              <Pressable
                accessibilityLabel="Close this batch"
                accessibilityRole="button"
                disabled={disabled || busy}
                onPress={() => setClosing(batch)}
                style={styles.linkTap}>
                <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.link}>
                  Close
                </Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {batches ? (
        <ChefActionButton disabled={disabled} icon="plus" label="Publish a batch" onPress={() => setAdding(true)} tone="neutral" />
      ) : null}
      {adding ? (
        <PublishSheet
          menuItemId={menuItemId}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            toast.show('Batch published');
            load().catch(() => undefined);
          }}
        />
      ) : null}
      <ConfirmDialog
        busy={busy}
        cancelLabel="Keep it open"
        confirmLabel="Close batch"
        message="Customers can’t order this dish any more today, unless you publish another batch. Orders you already have stay."
        onCancel={() => setClosing(null)}
        onConfirm={() => {
          close().catch(() => undefined);
        }}
        title="Close this batch?"
        tone="danger"
        visible={closing !== null}
      />
    </>
  );
}

const styles = StyleSheet.create({
  heading: {gap: 2, marginTop: spacing.xs},
  title: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  hint: {color: colors.textSecondary, fontSize: typography.small},
  group: {gap: spacing.xs},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  copy: {flex: 1, minWidth: 0, gap: 2},
  name: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  linkTap: {minHeight: touchTarget.minimum, minWidth: touchTarget.minimum, alignItems: 'flex-end', justifyContent: 'center'},
  link: {color: colors.flameRedAccessible, fontSize: typography.body, fontWeight: fontWeight.semibold},
});
