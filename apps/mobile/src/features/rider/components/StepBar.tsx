import React from 'react';
import {Text, View} from 'react-native';
import {font, themedStyles, typography} from '../theme';
import {useStrings} from '../strings/StringsProvider';

const STEPS = [1, 2, 3, 4];

/**
 * The route strip (prototype v15): four stops side by side, each a 4 dp bar over its name; done stops green, the current
 * one flame red. On a trip the stops are named (To kitchen, At kitchen, To customer, Hand over) and it reads "Trip step
 * N of 4"; pass `label` to say what the steps are instead, and the stops go unnamed. It opens the trip step's body.
 */
export function StepBar({step, label}: {step: number; label?: string}) {
  const {strings} = useStrings();
  const names = label ? undefined : strings.status.route;
  return (
    <View accessible accessibilityLabel={label ?? strings.status.tripStep(step)} style={styles.bar} testID="rider-step-bar">
      {STEPS.map(n => (
        <View key={n} style={[styles.stop, n < step && styles.stopDone, n === step && styles.stopCurrent]} testID={`rider-step-${n}`}>
          {names ? (
            <Text style={[styles.name, n < step && styles.nameDone, n === step && styles.nameCurrent]} numberOfLines={2}>
              {names[n - 1]}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = themedStyles(c => ({
  bar: {flexDirection: 'row', gap: 4},
  stop: {flex: 1, paddingTop: 8, borderTopWidth: 4, borderTopColor: c.border},
  stopDone: {borderTopColor: c.success},
  stopCurrent: {borderTopColor: c.flameRed},
  name: {fontFamily: font.bold, fontSize: typography.tiny, color: c.textSecondary},
  nameDone: {color: c.successText},
  nameCurrent: {color: c.textPrimary},
}));
