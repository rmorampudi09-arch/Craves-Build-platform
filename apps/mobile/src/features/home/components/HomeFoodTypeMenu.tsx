import React, {useRef, useState} from 'react';
import {Modal, Pressable, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type ViewStyle} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {colors, fontWeight, radius, spacing, touchTarget, typography, iconSize} from '../../../design/tokens';
import {VegMark} from '../../chefShell/components/ui/VegMark';
import type {DiscoveryDietOption} from '../../discoveryFilters/state/discoveryFilterSlice';

type Frame = {x: number; y: number; width: number; height: number};

const OPTIONS: readonly {diet: DiscoveryDietOption | null; label: string}[] = [
  {diet: null, label: 'Include non-veg'},
  {diet: 'VEG', label: 'Only veg'},
  {diet: 'EGG', label: 'Only egg'},
];

const TONES: Record<DiscoveryDietOption, {text: string; soft: string; border: string}> = {
  VEG: {text: colors.successText, soft: colors.successSoft, border: colors.successText},
  EGG: {text: colors.warningText, soft: colors.warningSoft, border: colors.warning},
  NON_VEG: {text: colors.error, soft: colors.errorSoft, border: colors.error},
};

const MENU_WIDTH = 208;

/** All food shows as non-veg: nothing is left out, so non-veg is included. */
const markOf = (diet: DiscoveryDietOption | null | undefined): DiscoveryDietOption => diet ?? 'NON_VEG';

/** Spoken name of the current choice; several diets (set from Filter & sort) read as "Only veg +1". */
export function foodTypePillLabel(diets: readonly DiscoveryDietOption[]): string {
  if (diets.length === 0) return 'Include non-veg';
  // Non-veg alone can only come from Filter & sort; this menu has no row for it.
  const first = OPTIONS.find(option => option.diet === diets[0])?.label ?? 'Only non-veg';
  return diets.length > 1 ? `${first} +${diets.length - 1}` : first;
}

interface HomeFoodTypeMenuProps {
  diets: readonly DiscoveryDietOption[];
  onChange: (diets: DiscoveryDietOption[]) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Round button with the food symbol of the current choice; it looks the same beside search and in the header. */
export function HomeFoodTypeMenu({diets, onChange, style, testID = 'home-food-type-pill'}: HomeFoodTypeMenuProps) {
  const pillRef = useRef<View>(null);
  const rootRef = useRef<View>(null);
  const [anchor, setAnchor] = useState<Frame | null>(null);
  const [root, setRoot] = useState<Frame | null>(null);
  const {width: windowWidth} = useWindowDimensions();
  const mark = markOf(diets[0]);
  const tone = TONES[mark];
  const close = () => {
    setAnchor(null);
    setRoot(null);
  };
  const choose = (diet: DiscoveryDietOption | null) => {
    close();
    onChange(diet ? [diet] : []);
  };

  // Page coordinates, not measureInWindow: on Android that subtracts the status bar on the page but
  // not inside the Modal, which put the menu 32 dp too high. The root offset covers a modal that doesn't start at 0.
  const menuTop = anchor && root ? anchor.y - root.y + anchor.height + spacing.xs : 0;
  const menuLeft = anchor && root
    ? Math.max(spacing.sm, Math.min(anchor.x - root.x + anchor.width - MENU_WIDTH, windowWidth - MENU_WIDTH - spacing.sm))
    : 0;

  return (
    <>
      <Pressable
        ref={pillRef}
        accessibilityRole="button"
        accessibilityLabel={`Food type, ${foodTypePillLabel(diets)}`}
        accessibilityHint="Opens non-veg, veg and egg choices"
        accessibilityState={{expanded: anchor !== null}}
        onPress={() =>
          pillRef.current?.measure((_x, _y, width, height, pageX, pageY) => setAnchor({x: pageX, y: pageY, width, height}))
        }
        style={({pressed}) => [
          styles.button,
          {backgroundColor: tone.soft, borderColor: tone.border},
          pressed && styles.buttonPressed,
          style,
        ]}
        testID={testID}>
        <View style={styles.buttonMark}>
          <VegMark type={mark} />
        </View>
      </Pressable>

      <Modal animationType="fade" onRequestClose={close} statusBarTranslucent transparent visible={anchor !== null}>
        <Pressable
          ref={rootRef}
          accessibilityLabel="Close food type choices"
          onLayout={() =>
            rootRef.current?.measure((_x, _y, width, height, pageX, pageY) => setRoot({x: pageX, y: pageY, width, height}))
          }
          onPress={close}
          style={StyleSheet.absoluteFill}>
          {root ? (
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Food type"
              style={[styles.menu, {top: menuTop, left: menuLeft}]}
              testID="home-food-type-menu">
              {OPTIONS.map(option => {
                const selected = option.diet === null ? diets.length === 0 : diets.length === 1 && diets[0] === option.diet;
                const optionTone = TONES[markOf(option.diet)];
                return (
                  <Pressable
                    key={option.label}
                    accessibilityRole="radio"
                    accessibilityState={{checked: selected}}
                    accessibilityLabel={option.label}
                    onPress={() => choose(option.diet)}
                    style={({pressed}) => [styles.row, selected && {backgroundColor: optionTone.soft}, pressed && styles.rowPressed]}>
                    <VegMark type={markOf(option.diet)} />
                    <Text style={[styles.rowLabel, selected && {color: optionTone.text, fontWeight: fontWeight.bold}]}>
                      {option.label}
                    </Text>
                    {selected ? <MaterialDesignIcons name="check" size={iconSize.sm} color={optionTone.text} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  // The 14 dp food mark reads small alone in a 44 dp circle.
  buttonMark: {transform: [{scale: 1.3}]},
  buttonPressed: {opacity: 0.78, transform: [{scale: 0.96}]},
  menu: {
    position: 'absolute',
    width: MENU_WIDTH,
    padding: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.white,
    shadowColor: colors.espressoBrown,
    shadowOpacity: 0.16,
    shadowRadius: 20,
    shadowOffset: {width: 0, height: 10},
    elevation: 12,
  },
  row: {
    minHeight: touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
  },
  rowPressed: {opacity: 0.78},
  rowLabel: {flex: 1, color: colors.textPrimary, fontSize: typography.body},
});
