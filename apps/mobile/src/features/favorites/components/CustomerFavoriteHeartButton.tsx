import React from 'react';
import {
  Pressable,
  StyleSheet,
  type GestureResponderEvent,
  type ColorValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {colors, radius, spacing, touchTarget, iconSize, photoGlassShadow} from '../../../design/tokens';

interface Props {
  favorite: boolean;
  pending?: boolean;
  disabled?: boolean;
  onToggle: () => void;
  itemLabel?: string;
  inactiveColor?: ColorValue;
  style?: StyleProp<ViewStyle>;
}

/** Clean favorite control with a transparent resting state and full-size tap target. */
export function CustomerFavoriteHeartButton({
  favorite,
  pending = false,
  disabled = false,
  onToggle,
  itemLabel = 'dish',
  inactiveColor = colors.espressoBrown,
  style,
}: Props) {
  const blocked = disabled || pending;
  const handlePress = (event: GestureResponderEvent) => {
    event.stopPropagation();
    if (!blocked) onToggle();
  };

  return (
    <Pressable
      accessibilityLabel={
        favorite ? `Remove ${itemLabel} from favorites` : `Save ${itemLabel} to favorites`
      }
      accessibilityRole="button"
      accessibilityState={{disabled: blocked, busy: pending, selected: favorite}}
      disabled={blocked}
      hitSlop={spacing.xs}
      onPress={handlePress}
      style={({pressed}) => [
        styles.button,
        style,
        pressed && !blocked && styles.pressed,
        pending && styles.pending,
        disabled && styles.disabled,
      ]}>
      <MaterialDesignIcons
        name={favorite ? 'heart' : 'heart-outline'}
        size={iconSize.md}
        color={favorite ? colors.flameRed : inactiveColor}
        style={!favorite && inactiveColor === colors.white ? photoGlassShadow : undefined}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: 'transparent',
  },
  pressed: {
    backgroundColor: colors.iconSurface,
    transform: [{scale: 0.96}],
  },
  pending: {opacity: 0.62},
  disabled: {opacity: 0.45},
});
