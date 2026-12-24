import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../../design/tokens';
import {Button} from '../../../shared/components/Button';
import {Chip} from '../../../shared/components/Chip';
import {Icon} from '../../../shared/components/Icon';
import {ChefSheet} from '../../chefShell/components/ui/ChefSheet';
import {bookedLabel, slotLabel, type ScheduleDay} from '../domain/scheduleSlots';
import {currentSchedule, type CheckoutScheduleModel} from '../state/useCheckoutSchedule';

function Option({label, detail, on, disabled, onPress}: {label: string; detail: string; on: boolean; disabled: boolean; onPress: () => void}) {
  return (
    <Pressable
      accessibilityLabel={`${label}. ${detail}`}
      accessibilityRole="radio"
      accessibilityState={{checked: on, disabled}}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [styles.option, pressed && styles.pressed]}>
      <View style={[styles.radio, on && styles.radioOn]} />
      <View style={styles.copy}>
        <Text style={styles.name}>{label}</Text>
        <Text style={styles.hint}>{detail}</Text>
      </View>
    </Pressable>
  );
}

/** "Deliver now" or "Pick a time" on the checkout page. Draws nothing unless the server takes bookings. */
export function ScheduleCard({schedule, disabled}: {schedule: CheckoutScheduleModel; disabled: boolean}) {
  const [days, setDays] = React.useState<ScheduleDay[] | null>(null);
  const [dayKey, setDayKey] = React.useState<string | null>(null);
  const [slot, setSlot] = React.useState<string | null>(null);
  if (!schedule.available) {
    return null;
  }
  const off = disabled || schedule.busy;
  const day = days?.find(item => item.key === dayKey) ?? days?.[0];
  const open = () => {
    const next = schedule.days();
    setDays(next);
    setSlot(schedule.time);
    setDayKey(next.find(item => item.slots.includes(schedule.time ?? ''))?.key ?? null);
  };
  return (
    <View style={styles.card} testID="checkout-schedule">
      <Option
        detail="The kitchen starts when it accepts"
        disabled={off}
        label="Deliver now"
        on={schedule.time === null}
        onPress={() => {
          if (schedule.time !== null) {
            schedule.choose(null).catch(() => undefined);
          }
        }}
      />
      <View style={styles.divider} />
      <Option
        detail={schedule.busy ? 'Saving…' : schedule.time ? `${bookedLabel(schedule.time)}. The chef confirms the time after you pay` : 'Choose a day and time'}
        disabled={off}
        label="Pick a time"
        on={schedule.time !== null}
        onPress={open}
      />
      {schedule.error ? (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {schedule.error}
        </Text>
      ) : null}
      <ChefSheet
        footer={
          days?.length ? (
            <Button
              disabled={!slot}
              label={slot ? `Book ${bookedLabel(slot)}` : 'Choose a time'}
              onPress={() => {
                setDays(null);
                schedule.choose(slot).catch(() => undefined);
              }}
            />
          ) : undefined
        }
        onClose={() => setDays(null)}
        title="Pick a time"
        visible={days !== null}>
        {day ? (
          <>
            <View style={styles.chips}>
              {days?.map(item => (
                <Chip key={item.key} label={item.label} onPress={() => setDayKey(item.key)} selected={item.key === day.key} />
              ))}
            </View>
            <Text style={styles.name}>{day.label}</Text>
            <View style={styles.chips}>
              {day.slots.map(time => (
                <Chip key={time} label={slotLabel(time)} onPress={() => setSlot(time)} selected={time === slot} />
              ))}
            </View>
          </>
        ) : (
          <Text style={styles.hint}>No time can be booked right now.</Text>
        )}
      </ChefSheet>
    </View>
  );
}

/** "Booked for tomorrow, 1:30 pm" on an order that is still on its way; draws nothing for an order without a booking. */
export function BookedTimeCard({checkoutId}: {checkoutId: string | null}) {
  const [booked, setBooked] = React.useState<{id: string; time: string; confirmed: boolean} | null>(null);
  React.useEffect(() => {
    if (!checkoutId) {
      return undefined;
    }
    let live = true;
    currentSchedule(checkoutId).then(
      schedule => live && setBooked(schedule && {id: checkoutId, time: schedule.requestedFulfilmentAt, confirmed: schedule.status === 'CONFIRMED'}),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [checkoutId]);
  if (!booked || booked.id !== checkoutId) {
    return null;
  }
  return (
    <View style={[styles.card, styles.booked]} testID="order-booked-time">
      <Icon color={colors.textPrimary} name="clock" size={iconSize.md} surface={false} />
      <View style={styles.copy}>
        <Text style={styles.name}>{`Booked for ${bookedLabel(booked.time)}`}</Text>
        <Text style={styles.hint}>{booked.confirmed ? 'The chef confirmed this time' : 'Waiting for the chef to confirm this time'}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  booked: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md},
  option: {
    minHeight: touchTarget.comfortable,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  pressed: {backgroundColor: colors.surfaceMuted},
  divider: {height: borderWidth.standard, marginHorizontal: spacing.md, backgroundColor: colors.border},
  radio: {width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.borderStrong},
  radioOn: {borderWidth: 7, borderColor: colors.flameRedAccessible},
  copy: {flex: 1, minWidth: 0, gap: 2},
  name: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  hint: {color: colors.textSecondary, fontSize: typography.small},
  error: {paddingHorizontal: spacing.md, paddingBottom: spacing.sm, color: colors.flameRedAccessible, fontSize: typography.small},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
