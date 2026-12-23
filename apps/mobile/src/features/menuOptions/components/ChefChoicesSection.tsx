import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {borderWidth, colors, fontWeight, radius, spacing, textDefaults, touchTarget, typography} from '../../../design/tokens';
import {IconButton} from '../../../shared/components/IconButton';
import {formatPrice} from '../../../shared/format/rupees';
import {FieldError, FormField, GroupLabel, OptionChip} from '../../chefMenu/components/DishFormField';
import {ChefSwitch} from '../../chefProfile/components/ChefSwitch';
import {ChefActionButton, ChefSheet} from '../../chefShell/components/ui';
import {
  CHOICES_MAX,
  GROUPS_MAX,
  NAME_MAX,
  chefGroupRule,
  finishGroup,
  groupForm,
  newChoice,
  newGroup,
  type ChefChoicesDraft,
  type ChoiceForm,
  type GroupForm,
} from '../domain/chefChoices';
import {MEAL_NAMES, MEAL_PERIODS, type OptionGroup} from '../domain/menuOptions';
import {useChefMealHours} from '../state/useChefMealHours';

function Copy({style, children}: {style: object; children: React.ReactNode}) {
  return (
    <Text allowFontScaling={textDefaults.allowFontScaling} style={style}>
      {children}
    </Text>
  );
}

/** "At least 1" with minus and plus. */
function Count({label, value, min, max, onChange}: {label: string; value: number; min: number; max: number; onChange: (value: number) => void}) {
  return (
    <View style={styles.count}>
      <Copy style={styles.countLabel}>{label}</Copy>
      <IconButton accessibilityLabel={`${label}: fewer`} disabled={value <= min} icon="minus" onPress={() => onChange(value - 1)} />
      <Copy style={styles.countValue}>{value}</Copy>
      <IconButton accessibilityLabel={`${label}: more`} disabled={value >= max} icon="plus" onPress={() => onChange(value + 1)} />
    </View>
  );
}

function GroupSheet({
  form,
  setForm,
  others,
  existing,
  onSave,
  onRemove,
}: {
  form: GroupForm;
  setForm: (form: GroupForm | null) => void;
  others: readonly OptionGroup[];
  existing: boolean;
  onSave: (group: OptionGroup) => void;
  onRemove: () => void;
}) {
  const [problem, setProblem] = React.useState<string | null>(null);
  const change = (next: Partial<GroupForm>) => {
    setProblem(null);
    setForm({...form, ...next});
  };
  const changeChoice = (id: string, next: Partial<ChoiceForm>) =>
    change({choices: form.choices.map(choice => (choice.id === id ? {...choice, ...next} : choice))});
  const save = () => {
    const finished = finishGroup(form, others);
    if ('problem' in finished) {
      setProblem(finished.problem);
    } else {
      onSave(finished.group);
    }
  };
  return (
    <ChefSheet
      footer={
        <View style={styles.footer}>
          {problem ? <FieldError message={problem} /> : null}
          <ChefActionButton label="Done" onPress={save} />
        </View>
      }
      onClose={() => setForm(null)}
      title={existing ? 'Edit choice group' : 'Add a choice group'}
      visible>
      <FormField
        label="Group name"
        maxLength={NAME_MAX}
        onChangeText={name => change({name})}
        placeholder="e.g. Size"
        value={form.name}
      />
      <View>
        <Count label="Customer picks at least" max={form.choices.length} min={0} onChange={minSelect => change({minSelect, maxSelect: Math.max(minSelect, form.maxSelect)})} value={form.minSelect} />
        <Count label="Customer picks at most" max={form.choices.length} min={1} onChange={maxSelect => change({maxSelect, minSelect: Math.min(maxSelect, form.minSelect)})} value={form.maxSelect} />
        <Copy style={styles.hint}>{chefGroupRule(form)}</Copy>
      </View>
      <GroupLabel label="Choices" />
      {form.choices.map((choice, index) => (
        <View key={choice.id} style={styles.choiceForm}>
          <View style={styles.flex2}>
            <FormField
              label={`Choice ${index + 1}`}
              maxLength={NAME_MAX}
              onChangeText={name => changeChoice(choice.id, {name})}
              placeholder="e.g. Half"
              value={choice.name}
            />
          </View>
          <View style={styles.flex}>
            <FormField
              accessibilityLabel={`Extra price of choice ${index + 1}`}
              keyboardType="decimal-pad"
              label="Extra"
              onChangeText={price => changeChoice(choice.id, {price})}
              placeholder="0"
              prefix="₹"
              value={choice.price}
            />
          </View>
          <IconButton
            accessibilityLabel={`Remove choice ${index + 1}`}
            disabled={form.choices.length <= 1}
            icon="close"
            onPress={() => {
              const choices = form.choices.filter(other => other.id !== choice.id);
              change({
                choices,
                maxSelect: Math.min(form.maxSelect, choices.length),
                minSelect: Math.min(form.minSelect, choices.length),
              });
            }}
          />
        </View>
      ))}
      {form.choices.length < CHOICES_MAX ? (
        <ChefActionButton icon="plus" label="Add a choice" onPress={() => change({choices: [...form.choices, newChoice()]})} tone="neutral" />
      ) : null}
      {existing ? <ChefActionButton icon="trash" label="Remove this group" onPress={onRemove} tone="ghost" /> : null}
    </ChefSheet>
  );
}

export interface ChefChoicesSectionProps {
  draft: ChefChoicesDraft;
  onChange: (next: ChefChoicesDraft) => void;
  /** The dish's own price as it stands in the form, such as "100". */
  price: string;
  disabled: boolean;
  error: string | null;
  onMealHours: () => void;
}

/** "Choices" and "Meals" on the dish form: what customers pick with the dish, and the meals it is sold at. */
export function ChefChoicesSection({draft, onChange, price, disabled, error, onMealHours}: ChefChoicesSectionProps) {
  const [form, setForm] = React.useState<GroupForm | null>(null);
  const {windows} = useChefMealHours();
  const {groups, mealPeriods} = draft;
  const setGroups = (next: OptionGroup[]) => onChange({...draft, groups: next});
  const existing = groups.some(group => group.id === form?.id);
  // A meal the dish already has stays there to be taken off, even if its hours are gone.
  const usable = MEAL_PERIODS.filter(meal => mealPeriods.includes(meal) || windows?.some(window => window.period === meal));
  return (
    <>
      <View style={styles.heading}>
        <Text accessibilityRole="header" allowFontScaling={textDefaults.allowFontScaling} style={styles.title}>
          Choices
        </Text>
        <Copy style={styles.hint}>
          {`Customers pick these on the dish.${Number(price) > 0 ? ` Extra prices add to ${formatPrice(price)}.` : ''}`}
        </Copy>
      </View>
      {groups.map(group => (
        <View key={group.id} style={styles.card}>
          <View style={styles.row}>
            <View style={styles.copy}>
              <Copy style={styles.groupName}>{group.name}</Copy>
              <Copy style={styles.hint}>{chefGroupRule(group)}</Copy>
            </View>
            <Pressable
              accessibilityLabel={`Edit ${group.name}`}
              accessibilityRole="button"
              disabled={disabled}
              hitSlop={{left: spacing.md, right: spacing.md}}
              onPress={() => setForm(groupForm(group))}
              style={styles.linkTap}>
              <Copy style={styles.link}>Edit</Copy>
            </Pressable>
          </View>
          {group.choices.map(choice => (
            <View key={choice.id} style={[styles.row, styles.divider]}>
              <View style={styles.copy}>
                <Copy style={styles.choiceName}>{choice.name}</Copy>
                {choice.available ? null : <Copy style={styles.hint}>Off, customers can’t pick it</Copy>}
              </View>
              <Copy style={styles.hint}>{`+${formatPrice(choice.priceDeltaPaise / 100)}`}</Copy>
              <ChefSwitch
                disabled={disabled}
                label={`${choice.name} in ${group.name}`}
                onChange={available =>
                  setGroups(
                    groups.map(other =>
                      other.id === group.id
                        ? {...group, choices: group.choices.map(item => (item.id === choice.id ? {...item, available} : item))}
                        : other,
                    ),
                  )
                }
                value={choice.available}
              />
            </View>
          ))}
        </View>
      ))}
      {groups.length < GROUPS_MAX ? (
        <ChefActionButton disabled={disabled} icon="plus" label="Add a choice group" onPress={() => setForm(newGroup())} tone="neutral" />
      ) : null}
      <Copy style={styles.hint}>{`Up to ${GROUPS_MAX} groups, ${CHOICES_MAX} choices each.`}</Copy>

      <View style={styles.heading}>
        <Text accessibilityRole="header" allowFontScaling={textDefaults.allowFontScaling} style={styles.title}>
          Meals
        </Text>
        <Copy style={styles.hint}>Customers can order this dish only during these meals.</Copy>
      </View>
      {usable.length ? (
        <View style={styles.chips}>
          {usable.map(meal => (
            <OptionChip
              accessibilityRole="checkbox"
              disabled={disabled}
              key={meal}
              label={MEAL_NAMES[meal]}
              onPress={() =>
                onChange({
                  ...draft,
                  mealPeriods: mealPeriods.includes(meal) ? mealPeriods.filter(item => item !== meal) : [...mealPeriods, meal],
                })
              }
              selected={mealPeriods.includes(meal)}
            />
          ))}
        </View>
      ) : null}
      <Copy style={styles.hint}>
        {usable.length || !windows
          ? 'With no meal picked, the dish follows your kitchen’s opening hours.'
          : 'Set your meal hours first, then pick the meals here.'}
      </Copy>
      <Pressable accessibilityRole="button" disabled={disabled} onPress={onMealHours} style={styles.linkTap}>
        <Copy style={styles.link}>Set meal hours</Copy>
      </Pressable>
      {error ? <FieldError message={error} /> : null}

      {form ? (
        <GroupSheet
          existing={existing}
          form={form}
          onRemove={() => {
            setGroups(groups.filter(group => group.id !== form.id));
            setForm(null);
          }}
          onSave={group => {
            setGroups(existing ? groups.map(other => (other.id === group.id ? group : other)) : [...groups, group]);
            setForm(null);
          }}
          others={groups}
          setForm={setForm}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  flex2: {flex: 2},
  footer: {gap: spacing.xs},
  heading: {gap: 2, marginTop: spacing.xs},
  title: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  hint: {color: colors.textSecondary, fontSize: typography.small},
  card: {borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  row: {
    minHeight: touchTarget.comfortable,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  divider: {borderTopWidth: borderWidth.standard, borderTopColor: colors.border},
  copy: {flex: 1, minWidth: 0, gap: 2},
  groupName: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  choiceName: {color: colors.textPrimary, fontSize: typography.body},
  linkTap: {minHeight: touchTarget.minimum, justifyContent: 'center', alignSelf: 'flex-start'},
  link: {color: colors.flameRedAccessible, fontSize: typography.body, fontWeight: fontWeight.semibold},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  count: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  countLabel: {flex: 1, color: colors.textPrimary, fontSize: typography.body},
  countValue: {minWidth: 24, textAlign: 'center', color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  choiceForm: {flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs},
});
