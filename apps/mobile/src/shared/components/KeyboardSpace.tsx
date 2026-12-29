import React from 'react';
import {Keyboard, KeyboardAvoidingView, Platform, View, type KeyboardAvoidingViewProps} from 'react-native';

type KeyboardSpaceProps = Pick<KeyboardAvoidingViewProps, 'children' | 'keyboardVerticalOffset' | 'pointerEvents' | 'style'>;

/** Keeps its content above the keyboard. */
export function KeyboardSpace(props: KeyboardSpaceProps) {
  return Platform.OS === 'android' ? <AndroidKeyboardSpace {...props} /> : <KeyboardAvoidingView behavior="padding" {...props} />;
}

/**
 * React Native's own view does this wrong on Android: it keeps a strip as high as the system bars after the keyboard
 * closes, and on a page that opens while the keyboard is already up it gives no space at all.
 */
function AndroidKeyboardSpace({keyboardVerticalOffset = 0, style, ...rest}: KeyboardSpaceProps) {
  const [keyboardTop, setKeyboardTop] = React.useState(() => Keyboard.metrics()?.screenY ?? null);
  const [bottom, setBottom] = React.useState(0);
  React.useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', event => setKeyboardTop(event.endCoordinates.screenY));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardTop(null));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const space = keyboardTop === null ? 0 : Math.max(0, bottom + keyboardVerticalOffset - keyboardTop);
  return (
    <View
      {...rest}
      onLayout={({nativeEvent: {layout}}) => setBottom(layout.y + layout.height)}
      style={[style, {paddingBottom: space}]}
    />
  );
}
