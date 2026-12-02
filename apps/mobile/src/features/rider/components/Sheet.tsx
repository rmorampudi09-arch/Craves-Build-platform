import React, {type PropsWithChildren} from 'react';
import {Modal, Pressable, Text, View} from 'react-native';
import {Icon, type IconName} from '../../../shared/components';
import {colors, font, indicLine, spacing, themedStyles} from '../theme';
import {useStrings} from '../strings/StringsProvider';

/**
 * A pop-up from the bottom (prototype v15 sheets): a grip, an optional round icon, a title, then what to do. Back closes
 * it, and so does a tap on the dimmed screen above it unless `modal` (a question that needs an answer). It slides up, or
 * just shows when the phone asks for less motion.
 */
export function Sheet({
  visible,
  still,
  title,
  icon,
  tone = 'stop',
  modal = false,
  onClose,
  testID,
  children,
}: PropsWithChildren<{
  visible: boolean;
  /** Reduce motion, as the screen read it. */
  still: boolean;
  title: string;
  /** A round icon beside the title: flame red for what stops the rider, brown for what to do soon. */
  icon?: IconName;
  tone?: 'stop' | 'soon';
  modal?: boolean;
  onClose: () => void;
  testID?: string;
}>) {
  const indic = useStrings().language !== 'en';
  return (
    <Modal transparent visible={visible} animationType={still ? 'none' : 'slide'} statusBarTranslucent onRequestClose={onClose} testID={testID}>
      <View style={styles.back}>
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          onPress={modal ? undefined : onClose}
          style={styles.above}
          testID={testID ? `${testID}-outside` : undefined}
        />
        <View accessibilityViewIsModal style={styles.sheet}>
          <View style={styles.grip} />
          <View style={styles.head}>
            {icon ? (
              <View style={[styles.icon, tone === 'soon' && styles.iconSoon]}>
                <Icon name={icon} size={26} color={tone === 'soon' ? colors.surface : colors.white} surface={false} />
              </View>
            ) : null}
            <Text accessibilityRole="header" style={[styles.title, indic && styles.titleIndic]}>
              {title}
            </Text>
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
}

const styles = themedStyles(c => ({
  back: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(38, 26, 21, 0.5)'},
  above: {flex: 1},
  sheet: {backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: spacing.md, paddingBottom: spacing.lg, gap: spacing.sm},
  grip: {width: 44, height: 5, borderRadius: 3, backgroundColor: c.border, alignSelf: 'center'},
  head: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  icon: {width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.flameRed},
  // Brown in the day, amber at night: what to do soon, never red.
  iconSoon: {backgroundColor: c.warningText},
  title: {flex: 1, fontFamily: font.bold, fontSize: 22, lineHeight: 28, color: c.textPrimary},
  titleIndic: indicLine(22),
}));
