import React from 'react';
import {Linking, Pressable, Text, View} from 'react-native';
import {Icon} from '../../../shared/components';
import {borderWidth, colors, font, iconSize, spacing, themedStyles, touchTarget} from '../theme';
import {useStrings} from '../strings/StringsProvider';

/**
 * The prototype's top bar (v15): a round Back on the left and Help on the right, which calls rider support. Help
 * shows only when the support number is known, which is after sign-in (it comes with /me).
 */
export function TopBar({onBack, supportPhone}: {onBack?: () => void; supportPhone?: string}) {
  const {strings} = useStrings();
  return (
    <View style={styles.bar}>
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.common.back}
          onPress={onBack}
          style={({pressed}) => [styles.round, pressed && styles.pressed]}
          testID="rider-back">
          <Icon name="arrow-left" size={iconSize.lg} color={colors.textPrimary} surface={false} />
        </Pressable>
      ) : null}
      {supportPhone ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.common.callSupport}
          onPress={() => Linking.openURL(`tel:${supportPhone}`).catch(() => undefined)}
          style={({pressed}) => [styles.help, pressed && styles.pressed]}
          testID="rider-help">
          <Icon name="phone" size={iconSize.sm} color={colors.flameRed} surface={false} />
          <Text style={styles.helpText}>{strings.help.title}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = themedStyles(c => ({
  bar: {
    minHeight: touchTarget.comfortable,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xxs,
  },
  round: {
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    borderRadius: touchTarget.minimum / 2,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  help: {
    marginLeft: 'auto',
    minHeight: touchTarget.minimum,
    paddingHorizontal: 14,
    borderRadius: touchTarget.minimum / 2,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  helpText: {fontFamily: font.bold, fontSize: 15, color: c.textPrimary},
  pressed: {backgroundColor: c.muted, transform: [{scale: 0.94}]},
}));
