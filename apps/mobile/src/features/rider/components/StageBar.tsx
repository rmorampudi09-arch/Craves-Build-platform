import React from 'react';
import {Text, View} from 'react-native';
import {font, indicLine, themedStyles} from '../theme';
import {useStrings} from '../strings/StringsProvider';

export type StageMark = 'done' | 'now' | 'todo';

/**
 * Where the rider is in one of the three steps, between Back and Help (prototype v15): the step's name over one short
 * segment per thing in it; done ones green, this one flame red and taller.
 */
export function StageBar({name, marks}: {name: string; marks: StageMark[]}) {
  const {strings, language} = useStrings();
  const t = strings.account.apply.three;
  const at = Math.max(0, marks.indexOf('now'));
  return (
    <View accessible accessibilityLabel={t.stageProgress(name, at + 1, marks.length)} style={styles.bar} testID="rider-stage-bar">
      <Text numberOfLines={1} style={[styles.name, language !== 'en' && styles.nameIndic]}>
        {name}
      </Text>
      <View style={styles.segments}>
        {marks.map((mark, index) => (
          // Segments are positions, not items: the index is their identity.
          <View key={index} style={[styles.segment, mark === 'done' && styles.done, mark === 'now' && styles.now]} />
        ))}
      </View>
    </View>
  );
}

const styles = themedStyles(c => ({
  bar: {maxWidth: 200, gap: 6},
  name: {fontFamily: font.bold, fontSize: 13, lineHeight: 16, color: c.textPrimary},
  nameIndic: indicLine(13),
  segments: {height: 12, flexDirection: 'row', alignItems: 'center', gap: 4},
  segment: {flex: 1, height: 8, borderRadius: 4, backgroundColor: c.border},
  done: {backgroundColor: c.success},
  now: {height: 12, borderRadius: 6, backgroundColor: c.flameRed},
}));
