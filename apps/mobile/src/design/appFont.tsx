import React, {useContext, type ComponentType} from 'react';
import {StyleSheet, type StyleProp, type TextInputProps, type TextStyle} from 'react-native';
import {colors} from './tokens';

/**
 * Outfit, the app-wide font the user chose from the font demo (2026-10-14).
 * MainApplication registers it natively with real 400/600/700 files, so fontWeight works.
 * On iOS the same three files are app resources listed under UIAppFonts in Info.plist.
 */
export const APP_FONT_FAMILY = 'Outfit';

/** As in the font demo: titles of 20 and up set 2% tighter, smaller text at Outfit's own spacing. */
export function appTracking(fontSize: number): number {
  return fontSize >= 20 ? Math.round(fontSize * -0.02 * 100) / 100 : 0;
}

/** Puts Outfit under a style that names no font; a style's own font or tracking still wins. */
export function withAppFont(style: StyleProp<TextStyle>): StyleProp<TextStyle> {
  const flat = StyleSheet.flatten(style) ?? {};
  if (flat.fontFamily) return style;
  return [{fontFamily: APP_FONT_FAMILY, letterSpacing: appTracking(flat.fontSize ?? 14)}, style];
}

type StyledProps = {style?: StyleProp<TextStyle>};

/**
 * React Native has no default-font setting, so this swaps the Text and TextInput that
 * `import {Text} from 'react-native'` returns (its getters re-read these modules on each access).
 * Call once from index.js before the app renders.
 * shortcut: relies on React Native's Libraries/ paths; recheck them on every React Native upgrade.
 */
export function installAppFont(): void {
  /* eslint-disable @react-native/no-deep-imports -- no public API for a default font */
  const textModule = require('react-native/Libraries/Text/Text');
  const textInputModule = require('react-native/Libraries/Components/TextInput/TextInput');
  const TextAncestorContext: React.Context<boolean> =
    require('react-native/Libraries/Text/TextAncestorContext').default;
  /* eslint-enable @react-native/no-deep-imports */

  const BaseText: ComponentType<StyledProps> = textModule.default;
  // Nested Text inherits its parent's font, so only the outermost Text gets the default.
  function AppText(props: StyledProps) {
    const nested = useContext(TextAncestorContext);
    return <BaseText {...props} style={nested ? props.style : withAppFont(props.style)} />;
  }
  textModule.default = Object.assign(AppText, BaseText);

  const BaseTextInput: ComponentType<StyledProps & Pick<TextInputProps, 'cursorColor' | 'selectionHandleColor'>> = textInputModule.default;
  function AppTextInput(props: StyledProps) {
    // The caret would otherwise take Android's default teal.
    return <BaseTextInput cursorColor={colors.flameRed} selectionHandleColor={colors.flameRed} {...props} style={withAppFont(props.style)} />;
  }
  // Keeps statics such as TextInput.State, which keyboard libraries call.
  textInputModule.default = Object.assign(AppTextInput, BaseTextInput);
}
