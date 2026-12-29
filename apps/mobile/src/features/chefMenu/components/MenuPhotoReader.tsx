import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {borderWidth, colors, fontWeight, radius, spacing, textDefaults, typography} from '../../../design/tokens';
import {ChefActionButton} from '../../chefShell/components/ui';
import {photoText} from '../../../core/media/photoText';
import {readMenuPhoto, type MenuPhotoDish} from './menuPhoto';

const NOTHING_READ = photoText.menuNone;

/**
 * A chef picks a photo of a menu; the dishes that could be read are listed, and choosing one opens the normal
 * add-dish form filled with its name, price and description. Nothing is created from the reading alone.
 */
export function MenuPhotoReader({onUse}: {onUse: (dish: MenuPhotoDish) => void}) {
  const [busy, setBusy] = React.useState(false);
  const [dishes, setDishes] = React.useState<MenuPhotoDish[] | null>(null);
  const [message, setMessage] = React.useState('');

  const read = async () => {
    setBusy(true);
    setMessage('');
    try {
      const found = await readMenuPhoto();
      if (found) {
        setDishes(found.length > 0 ? found : null);
        setMessage(found.length > 0 ? '' : NOTHING_READ);
      }
    } catch {
      setMessage(NOTHING_READ);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.box}>
      <ChefActionButton busy={busy} icon="camera" label={photoText.menuRead} onPress={read} tone="neutral" />
      {message ? (
        <Text accessibilityLiveRegion="polite" allowFontScaling={textDefaults.allowFontScaling} style={styles.hint}>
          {message}
        </Text>
      ) : null}
      {dishes ? (
        <View style={styles.list}>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.title}>
            {photoText.menuFound}
          </Text>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.hint}>
            {photoText.menuHint}
          </Text>
          {dishes.map((dish, index) => (
            <View key={`${index}-${dish.itemName}`} style={styles.row}>
              <Text allowFontScaling={textDefaults.allowFontScaling} numberOfLines={2} style={styles.name}>
                {dish.price ? `${dish.itemName} · ₹${dish.price}` : dish.itemName}
              </Text>
              <ChefActionButton accessibilityLabel={`${photoText.use} ${dish.itemName}`} compact label={photoText.use} onPress={() => onUse(dish)} />
            </View>
          ))}
          <ChefActionButton label={photoText.close} onPress={() => setDishes(null)} tone="ghost" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {gap: spacing.xs},
  list: {
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  title: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.semibold},
  hint: {color: colors.textSecondary, fontSize: typography.small},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  name: {flex: 1, color: colors.textPrimary, fontSize: typography.body},
});
