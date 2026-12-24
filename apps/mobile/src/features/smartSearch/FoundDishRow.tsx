import React from 'react';
import {ActivityIndicator, Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {useAppDispatch, useAppSelector} from '../../app/store/hooks';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Icon} from '../../shared/components/Icon';
import {formatPrice} from '../../shared/format/rupees';
import {askKitchenSwitch} from '../cart/components/KitchenSwitchDialog';
import {addCartItem, switchCartKitchen} from '../cart/state/cartMutations';
import {VegMark, type VegMarkType} from '../chefShell/components/ui/VegMark';
import {formatDistance} from '../home/homePresentation';
import {menuOptionsApi} from '../menuOptions/api/menuOptionsApi';
import {isAdvancedFeatureOn} from '../../core/advanced/advancedFeatures';
import type {FoundDish} from './smartSearch';

/** ADD from a list: straight into the cart, or the dish page first when the dish asks for a choice or has meal hours. */
function useAdd(dish: FoundDish, onOpen: () => void) {
  const dispatch = useAppDispatch();
  const cart = useAppSelector(state => state.cart.snapshot);
  const [adding, setAdding] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const add = async () => {
    if (adding) {
      return;
    }
    setAdding(true);
    setError(null);
    try {
      if (isAdvancedFeatureOn('menu-options')) {
        // Unreadable choices: the dish page has its own way to try again.
        const [options] = await menuOptionsApi.lookup([dish.menuItemId]).catch(() => [{groups: [null], mealPeriods: []}]);
        if (options && (options.groups.length || options.mealPeriods.length)) {
          onOpen();
          return;
        }
      }
      if (cart?.lines.some(line => line.kitchenId !== dish.kitchenId)) {
        askKitchenSwitch({
          cartLines: cart.lines,
          newDish: {
            name: dish.itemName,
            kitchenName: dish.kitchenName,
            priceLabel: formatPrice(dish.pricePaise / 100),
            imageUrl: dish.imageUrl,
          },
          onReplace: () => {
            dispatch(
              switchCartKitchen({expectedSnapshot: cart, menuItemId: dish.menuItemId, quantity: 1, expectedKitchenId: dish.kitchenId}),
            ).then(outcome => outcome.status === 'FAILED' && setError(outcome.error.message));
          },
        });
        return;
      }
      const outcome = await dispatch(addCartItem({menuItemId: dish.menuItemId, quantity: 1}));
      if (outcome.status === 'FAILED') {
        setError(outcome.error.message);
      }
    } catch {
      setError('That didn’t work. Try again.');
    } finally {
      setAdding(false);
    }
  };
  const inCart = cart?.lines.find(line => line.menuItemId === dish.menuItemId)?.quantity ?? 0;
  return {add, adding, error, inCart};
}

/** One dish found by smart search or Ask Craves: photo, name, kitchen, price and ADD. */
export function FoundDishRow({dish, small = false, divider, onOpen}: {dish: FoundDish; small?: boolean; divider: boolean; onOpen: () => void}) {
  const {add, adding, error, inCart} = useAdd(dish, onOpen);
  const [noPhoto, setNoPhoto] = React.useState(false);
  const price = formatPrice(dish.pricePaise / 100);
  const size = small ? styles.photoSmall : styles.photo;
  return (
    <View style={[styles.row, small && styles.rowSmall, divider && styles.divider]}>
      <Pressable accessibilityLabel={`Open ${dish.itemName}`} accessibilityRole="button" onPress={onOpen} style={styles.open}>
        {dish.imageUrl && !noPhoto ? (
          <Image accessibilityIgnoresInvertColors onError={() => setNoPhoto(true)} resizeMode="cover" source={{uri: dish.imageUrl}} style={size} />
        ) : (
          <View accessibilityElementsHidden style={[size, styles.noPhoto]}>
            <Icon color={colors.textSecondary} name="meal" size={iconSize.md} surface={false} />
          </View>
        )}
        <View style={styles.copy}>
          <View style={styles.nameRow}>
            {dish.foodType ? <VegMark type={dish.foodType as VegMarkType} /> : null}
            <Text style={styles.name}>{dish.itemName}</Text>
          </View>
          <Text style={styles.hint}>
            {[dish.kitchenName, small ? price : dish.distanceMeters !== null ? formatDistance(dish.distanceMeters) : ''].filter(Boolean).join(' · ')}
          </Text>
          {small ? null : <Text style={styles.price}>{price}</Text>}
          {error ? (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {error}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <Pressable
        accessibilityLabel={inCart ? `${inCart} ${dish.itemName} in your cart. Open the dish` : `Add ${dish.itemName} to cart`}
        accessibilityRole="button"
        accessibilityState={{busy: adding, disabled: adding}}
        disabled={adding}
        onPress={() => {
          if (inCart) {
            onOpen();
          } else {
            add().catch(() => undefined);
          }
        }}
        style={({pressed}) => [styles.add, pressed && styles.addPressed]}>
        {adding ? <ActivityIndicator color={colors.flameRed} /> : <Text style={styles.addText}>{inCart ? `${inCart} in cart` : 'ADD'}</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm},
  rowSmall: {paddingHorizontal: spacing.md},
  divider: {borderTopWidth: borderWidth.standard, borderTopColor: colors.border},
  open: {flex: 1, minWidth: 0, minHeight: touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  photo: {width: 72, height: 72, borderRadius: radius.md},
  photoSmall: {width: 56, height: 56, borderRadius: radius.md},
  noPhoto: {alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceMuted},
  copy: {flex: 1, minWidth: 0, gap: 2},
  nameRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
  name: {flexShrink: 1, color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  hint: {color: colors.textSecondary, fontSize: typography.small},
  price: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  error: {color: colors.flameRedAccessible, fontSize: typography.small},
  add: {
    minWidth: 72,
    minHeight: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.flameRed,
    backgroundColor: colors.white,
  },
  addPressed: {backgroundColor: colors.surfaceMuted},
  addText: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.bold},
});
