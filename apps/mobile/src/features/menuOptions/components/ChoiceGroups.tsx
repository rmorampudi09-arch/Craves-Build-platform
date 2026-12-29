import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../../design/tokens';
import {Icon} from '../../../shared/components/Icon';
import {formatPrice} from '../../../shared/format/rupees';
import {groupRule, togglePick, type DishOptions, type OptionGroup} from '../domain/menuOptions';

/** The round or square mark in front of a choice; the row around it carries the role and the state. */
export function ChoiceMark({round = false, on}: {round?: boolean; on: boolean}) {
  return (
    <View style={[styles.mark, round && styles.markRound, on && (round ? styles.radioOn : styles.checkOn)]}>
      {on && !round ? <Icon color={colors.white} name="check" size={iconSize.xs} surface={false} /> : null}
    </View>
  );
}

function Group({
  group,
  basePaise,
  picks,
  onChange,
  disabled,
}: {
  group: OptionGroup;
  basePaise: number;
  picks: readonly string[];
  onChange: (picks: string[]) => void;
  disabled: boolean;
}) {
  const one = group.maxSelect === 1;
  const full = !one && group.choices.filter(choice => picks.includes(choice.id)).length >= group.maxSelect;
  const required = group.minSelect > 0;
  // A size-like group: the one that costs nothing extra shows the dish's own price.
  const sized = one && required && group.choices.some(choice => choice.priceDeltaPaise > 0);
  return (
    <View style={styles.group}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>
          {group.name}
        </Text>
        <View style={[styles.tag, required && styles.tagRequired]}>
          <Text style={[styles.tagText, required && styles.tagTextRequired]}>{groupRule(group)}</Text>
        </View>
      </View>
      <View style={styles.card}>
        {group.choices.map((choice, index) => {
          const on = picks.includes(choice.id);
          const blocked = disabled || !choice.available || (full && !on);
          const price =
            choice.priceDeltaPaise > 0 ? `+${formatPrice(choice.priceDeltaPaise / 100)}` : sized ? formatPrice(basePaise / 100) : '';
          const right = choice.available ? price : 'Off today';
          return (
            <Pressable
              accessibilityLabel={[choice.name, right.replace('+', 'plus ')].filter(Boolean).join(', ')}
              accessibilityRole={one ? 'radio' : 'checkbox'}
              accessibilityState={{checked: on, disabled: blocked}}
              disabled={blocked}
              key={choice.id}
              onPress={() => {
                const next = togglePick(group, picks, choice.id);
                if (next) {
                  onChange(next);
                }
              }}
              style={({pressed}) => [
                styles.row,
                index > 0 && styles.rowDivider,
                (!choice.available || (full && !on)) && styles.rowOff,
                pressed && styles.pressed,
              ]}>
              <ChoiceMark on={on} round={one} />
              <Text style={styles.name}>{choice.name}</Text>
              {right ? <Text style={styles.price}>{right}</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Every choice group of a dish, as on the approved board: radio rows for one-of groups, tick rows for the others. */
export function ChoiceGroups({
  options,
  basePaise,
  picks,
  onChange,
  disabled = false,
}: {
  options: DishOptions;
  basePaise: number;
  picks: readonly string[];
  onChange: (picks: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <>
      {options.groups.map(group => (
        <Group basePaise={basePaise} disabled={disabled} group={group} key={group.id} onChange={onChange} picks={picks} />
      ))}
    </>
  );
}

/** The muted box with a clock that says when the dish is served. */
export function MealHoursNote({text}: {text: string}) {
  return (
    <View style={styles.info}>
      <Icon color={colors.textSecondary} name="clock" size={iconSize.sm} surface={false} />
      <Text style={styles.infoText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  group: {gap: spacing.xs},
  heading: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  title: {flex: 1, color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  tag: {paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted},
  tagRequired: {backgroundColor: colors.espresso},
  tagText: {color: colors.textPrimary, fontSize: 13, fontWeight: fontWeight.semibold},
  tagTextRequired: {color: colors.white},
  card: {
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
    overflow: 'hidden',
  },
  row: {
    minHeight: touchTarget.comfortable,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  rowDivider: {borderTopWidth: borderWidth.standard, borderTopColor: colors.border},
  rowOff: {opacity: 0.5},
  pressed: {backgroundColor: colors.surfaceMuted},
  name: {flex: 1, color: colors.textPrimary, fontSize: typography.body},
  price: {color: colors.textSecondary, fontSize: typography.small, fontVariant: ['tabular-nums']},
  mark: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: borderWidth.strong,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markRound: {borderRadius: radius.pill},
  checkOn: {borderColor: colors.flameRedAccessible, backgroundColor: colors.flameRedAccessible},
  radioOn: {borderWidth: 7, borderColor: colors.flameRedAccessible},
  info: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.muted,
  },
  infoText: {flex: 1, color: colors.textSecondary, fontSize: 13, lineHeight: 18},
});
