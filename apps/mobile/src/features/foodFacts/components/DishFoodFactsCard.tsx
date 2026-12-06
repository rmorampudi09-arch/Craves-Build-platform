import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useAdvancedFeature} from '../../../core/advanced/advancedFeatures';
import {borderWidth, colors, elevation, fontWeight, radius, spacing, typography} from '../../../design/tokens';
import {foodFactsApi, type PublicFoodFacts} from '../api/foodFactsApi';
import {ALLERGEN_NAMES, allergenList} from '../domain/foodFacts';

/**
 * "INGREDIENTS & ALLERGENS" on the customer's dish page. Shows only when the chef has published facts for the
 * dish; a dish without them, a switched-off feature or a failed read leaves no card and no message.
 */
export function DishFoodFactsCard({menuItemId}: {menuItemId: string}) {
  const on = useAdvancedFeature('food-facts');
  const [facts, setFacts] = React.useState<PublicFoodFacts | null>(null);

  React.useEffect(() => {
    setFacts(null);
    if (!on) {
      return undefined;
    }
    const abort = new AbortController();
    foodFactsApi.publicFacts(menuItemId, abort.signal).then(
      loaded => abort.signal.aborted || setFacts(loaded),
      () => undefined,
    );
    return () => abort.abort();
  }, [menuItemId, on]);

  if (!facts) {
    return null;
  }
  return (
    <View style={styles.card} testID="dish-food-facts">
      <Text style={styles.label}>INGREDIENTS & ALLERGENS</Text>
      {facts.allergens.length ? (
        <View style={styles.block}>
          <Text style={styles.strong}>Contains</Text>
          <View accessibilityLabel={`Contains ${allergenList(facts.allergens)}`} style={styles.pills}>
            {facts.allergens.map(item => (
              <View key={item} style={styles.pill}>
                <Text style={styles.pillText}>{ALLERGEN_NAMES[item]}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : (
        <Text style={styles.body}>The chef says it has none of the listed allergens.</Text>
      )}
      {facts.mayContain.length ? (
        <Text style={styles.muted}>May contain {allergenList(facts.mayContain).toLowerCase()}</Text>
      ) : null}
      {facts.ingredients.length ? <Text style={styles.body}>{facts.ingredients.join(', ')}</Text> : null}
      {facts.disclaimer ? <Text style={styles.disclaimer}>{facts.disclaimer}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Same card as "PREPARED BY" under it.
  card: {
    marginTop: spacing.md,
    padding: spacing.sm,
    gap: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
    ...elevation.card,
  },
  label: {color: colors.textSecondary, fontSize: typography.tiny, fontWeight: fontWeight.bold, letterSpacing: 0.8},
  block: {gap: spacing.xs},
  strong: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  pills: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  pill: {paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, borderRadius: radius.pill, backgroundColor: colors.errorSoft},
  pillText: {color: colors.error, fontSize: typography.small, fontWeight: fontWeight.semibold},
  body: {color: colors.textPrimary, fontSize: typography.small, lineHeight: 20},
  muted: {color: colors.textSecondary, fontSize: typography.small},
  disclaimer: {color: colors.textSecondary, fontSize: 13, lineHeight: 18},
});
