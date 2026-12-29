import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {colors, spacing, typography} from '../../design/tokens';
import {Chip} from '../../shared/components/Chip';
import {timeOptions} from '../chefSchedule/domain/openingHours';
import {ChefDatePicker} from '../chefSubscription/components/ChefDatePicker';
import {clockText, indiaDayText, whenMoment, type When} from './indiaTime';
import {pageStyles} from './pageParts';

/** A date and a time side by side; tapping one opens its month or its times below. `min` is the first day, "2026-11-15". */
export function WhenPicker({value, min, onChange}: {value: When; min: string; onChange: (value: When) => void}) {
  const [open, setOpen] = React.useState<'date' | 'time' | null>(null);
  const field = (kind: 'date' | 'time', label: string, text: string | null) => (
    <View style={[pageStyles.flex, pageStyles.group]}>
      <Text style={pageStyles.label}>{label}</Text>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{expanded: open === kind}}
        accessibilityValue={{text: text ?? 'Not chosen'}}
        onPress={() => setOpen(open === kind ? null : kind)}
        style={({pressed}) => [pageStyles.input, styles.field, open === kind && styles.fieldOpen, pressed && pageStyles.pressed]}>
        <Text style={text ? styles.chosen : styles.empty}>{text ?? 'Choose'}</Text>
      </Pressable>
    </View>
  );
  return (
    <View style={pageStyles.group}>
      <View style={pageStyles.row}>
        {field('date', 'Date', value.date && indiaDayText(whenMoment({date: value.date, time: '12:00'})!))}
        {field('time', 'Time', value.time && clockText(value.time))}
      </View>
      {open === 'date' ? (
        <ChefDatePicker
          min={min}
          onChange={date => {
            onChange({...value, date});
            setOpen(value.time ? null : 'time');
          }}
          value={value.date}
        />
      ) : null}
      {open === 'time' ? (
        <View style={styles.times}>
          {timeOptions(value.time ? [value.time] : []).map(time => (
            <Chip
              key={time}
              label={clockText(time)}
              onPress={() => {
                onChange({...value, time});
                setOpen(null);
              }}
              selected={time === value.time}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {justifyContent: 'center'},
  fieldOpen: {borderColor: colors.flameRed},
  chosen: {color: colors.textPrimary, fontSize: typography.body},
  empty: {color: colors.placeholder, fontSize: typography.body},
  times: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
