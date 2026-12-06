import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {colors, fontWeight, spacing, textDefaults, typography} from '../../../design/tokens';
import {
  ALLERGENS,
  ALLERGEN_NAMES,
  COMMON_ALLERGENS,
  toggleContains,
  toggleMayContain,
  type Allergen,
  type FoodFactsDraft,
} from '../../foodFacts/domain/foodFacts';
import {FieldError, FormField, GroupLabel, OptionChip} from './DishFormField';

interface Props {
  draft: FoodFactsDraft;
  onChange: (next: FoodFactsDraft) => void;
  disabled: boolean;
  error: string | null;
}

/**
 * "Ingredients & allergens (optional)" at the end of the dish form: what the dish contains, what it may contain,
 * and its ingredients. Customers see it on the dish page once the chef has answered the allergen question.
 */
export function DishFoodFactsSection({draft, onChange, disabled, error}: Props) {
  const [allContains, setAllContains] = React.useState(false);
  const [allMay, setAllMay] = React.useState(false);

  // The common ones, plus any other the chef already picked, until "More…" shows the whole list.
  const containsShown = allContains
    ? ALLERGENS
    : ALLERGENS.filter(item => COMMON_ALLERGENS.includes(item) || draft.allergens.includes(item));
  // "May contain" never offers what the dish is already said to contain.
  const mayShown = (allMay ? ALLERGENS : draft.mayContain).filter(item => !draft.allergens.includes(item));

  const chip = (item: Allergen, selected: boolean, onPress: () => void, group: string) => (
    <OptionChip
      accessibilityLabel={`${group}: ${ALLERGEN_NAMES[item]}`}
      accessibilityRole="checkbox"
      disabled={disabled}
      key={item}
      label={ALLERGEN_NAMES[item]}
      onPress={onPress}
      selected={selected}
    />
  );

  return (
    <>
      <Text accessibilityRole="header" allowFontScaling={textDefaults.allowFontScaling} style={styles.heading}>
        INGREDIENTS & ALLERGENS <Text style={styles.optional}>(optional)</Text>
      </Text>
      <View style={styles.group}>
        <GroupLabel label="It contains" />
        <View style={styles.options}>
          {containsShown.map(item =>
            chip(item, draft.allergens.includes(item), () => onChange(toggleContains(draft, item)), 'It contains'),
          )}
          {allContains ? null : (
            <OptionChip
              accessibilityLabel="More allergens"
              accessibilityRole="button"
              disabled={disabled}
              label="More…"
              onPress={() => setAllContains(true)}
              selected={false}
            />
          )}
          <OptionChip
            accessibilityRole="checkbox"
            disabled={disabled}
            label="None of these"
            onPress={() => onChange(toggleContains(draft, 'NONE'))}
            selected={draft.noneOfThese}
          />
        </View>
      </View>
      <View style={styles.group}>
        <GroupLabel label="May contain" />
        <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
          Small amounts from the same kitchen or oil.
        </Text>
        <View style={styles.options}>
          {mayShown.map(item =>
            chip(item, draft.mayContain.includes(item), () => onChange(toggleMayContain(draft, item)), 'May contain'),
          )}
          {allMay ? null : (
            <OptionChip
              accessibilityLabel="Add a may-contain allergen"
              accessibilityRole="button"
              disabled={disabled}
              label="+ Add"
              onPress={() => setAllMay(true)}
              selected={false}
            />
          )}
        </View>
      </View>
      <FormField
        editable={!disabled}
        helper="Separate them with commas."
        label="Ingredients"
        multiline
        onChangeText={ingredients => onChange({...draft, ingredients})}
        placeholder="Rice, urad dal, ghee, potato, onion, spices"
        value={draft.ingredients}
      />
      {error ? <FieldError message={error} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  heading: {
    marginTop: spacing.xs,
    color: colors.textSecondary,
    fontSize: typography.small,
    fontWeight: fontWeight.extrabold,
    letterSpacing: 0.6,
  },
  optional: {fontWeight: fontWeight.medium, letterSpacing: 0},
  group: {gap: 6},
  options: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  helper: {color: colors.textSecondary, fontSize: typography.small},
});
