import React from 'react';
import {Platform, View, type StyleProp, type ViewStyle} from 'react-native';
import {SafeAreaView, useSafeAreaInsets, type Edge} from 'react-native-safe-area-context';

interface SafePageProps {
  children?: React.ReactNode;
  edges: Edge[];
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * The page frame that keeps clear of the clock and the system bars. Android's SafeAreaView adds its space one step
 * after the first draw, so on a busy phone a page opened under the clock and then dropped; here the space is there from the start.
 */
export function SafePage(props: SafePageProps) {
  return Platform.OS === 'android' ? <AndroidSafePage {...props} /> : <SafeAreaView {...props} />;
}

function AndroidSafePage({children, edges, style, testID}: SafePageProps) {
  const insets = useSafeAreaInsets();
  const space = (edge: Edge) => (edges.includes(edge) ? insets[edge] : 0);
  return (
    <View
      style={[
        style,
        {paddingTop: space('top'), paddingBottom: space('bottom'), paddingLeft: space('left'), paddingRight: space('right')},
      ]}
      testID={testID}>
      {children}
    </View>
  );
}
