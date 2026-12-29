import React, {useContext} from 'react';
import {Pressable, StyleProp, StyleSheet, ViewStyle} from 'react-native';
import {
  borderWidth,
  colors,
  iconSize,
  radius,
  touchTarget,
} from '../../design/tokens';
import {useReducedMotionPreference} from '../../design/reducedMotion';
import {Icon, IconName, IconTileContext} from './Icon';
import {LoadingIndicator} from './LoadingIndicator';

export interface IconButtonProps {
  icon: IconName;
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  /** Leaves the page: drawn dark, like the back arrow, not red like an action. */
  leaves?: boolean;
  variant?: 'plain' | 'surface' | 'primary';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function IconButton({
  icon,
  accessibilityLabel,
  onPress,
  disabled = false,
  loading = false,
  leaves = icon === 'arrow-left',
  variant = 'plain',
  style,
  testID,
}: IconButtonProps) {
  const reduceMotion = useReducedMotionPreference();
  const tile = useContext(IconTileContext);
  const blocked = disabled || loading;
  // Back is navigation, not an action: the same dark arrow on every page.
  const foreground =
    variant === 'primary' ? colors.white : leaves ? colors.espressoBrown : colors.flameRed;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{disabled: blocked, busy: loading}}
      disabled={blocked}
      onPress={onPress}
      testID={testID}
      style={({pressed}) => [
        styles.base,
        tile && styles.tile,
        variant === 'surface' && styles.surface,
        variant === 'primary' && styles.primary,
        blocked && styles.disabled,
        pressed && !blocked && styles.pressed,
        pressed && !blocked && !reduceMotion && styles.pressedMotion,
        style,
      ]}>
      {loading ? (
        <LoadingIndicator
          accessible={false}
          accessibilityLabel={`${accessibilityLabel} in progress`}
          color={foreground}
        />
      ) : (
        <Icon name={icon} size={iconSize.md} color={foreground} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tile: {backgroundColor: colors.iconSurface},
  surface: {
    backgroundColor: colors.iconSurface,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
  },
  primary: {backgroundColor: colors.flameRed},
  disabled: {opacity: 0.48},
  pressed: {opacity: 0.82},
  pressedMotion: {transform: [{scale: 0.96}]},
});
