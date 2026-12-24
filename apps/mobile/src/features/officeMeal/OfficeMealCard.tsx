import React from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {colors, fontWeight, iconSize, spacing, touchTarget, typography} from '../../design/tokens';
import {Chip} from '../../shared/components/Chip';
import {Icon} from '../../shared/components/Icon';
import {ChefSwitch} from '../chefProfile/components/ChefSwitch';
import {pageStyles} from '../partyOrders/pageParts';
import {teamMoney} from '../teamMeals/teamMealsApi';
import type {OfficeMealModel} from './officeMeal';

function detail({companyName, mealsLeft, people, problem, share}: OfficeMealModel): string {
  if (problem) return problem;
  const left = people === null ? `${mealsLeft} ${mealsLeft === 1 ? 'meal' : 'meals'} left today` : `for ${people} people`;
  return share === null ? left : `${companyName} pays ${teamMoney(share)} · ${left}`;
}

/** "Office meal" in the cart: the company pays a part. Draws nothing unless it pays right now, or `note` has something to say. */
export function OfficeMealCard({office, note}: {office: OfficeMealModel; note: string | null}) {
  if (!office.shown && !note) return null;
  return (
    <View style={styles.stack} testID="office-meal">
      {office.shown ? (
        <View style={styles.row}>
          <Icon name="office" size={iconSize.md} color={colors.espressoBrown} surface={false} />
          <View style={styles.copy}>
            <Text style={styles.title}>Office meal</Text>
            <Text style={styles.detail}>{detail(office)}</Text>
          </View>
          {office.retry ? (
            <Pressable accessibilityRole="button" onPress={office.retry} style={styles.retry}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          ) : (
            <ChefSwitch
              label="Use office meal"
              value={office.charge !== null}
              disabled={office.share === null}
              onChange={value => (value ? office.turnOn() : office.turnOff())}
            />
          )}
        </View>
      ) : null}
      {office.shown && office.seatLimit > 1 ? (
        <View style={styles.kinds}>
          <Chip label="My meal" selected={office.people === null} onPress={() => office.setPeople(null)} />
          <Chip label="Team meal" selected={office.people !== null} onPress={() => office.setPeople(office.people ?? '2')} />
          {office.people === null ? null : (
            <TextInput
              accessibilityLabel="How many people"
              keyboardType="number-pad"
              maxLength={6}
              onChangeText={typed => office.setPeople(typed.replace(/\D/g, ''))}
              style={[pageStyles.input, styles.people]}
              value={office.people}
            />
          )}
        </View>
      ) : null}
      {note ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{note}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {gap: spacing.sm, paddingVertical: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchTarget.minimum},
  copy: {flex: 1, minWidth: 0, gap: 2},
  title: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  detail: {color: colors.textSecondary, fontSize: typography.small},
  retry: {minHeight: touchTarget.minimum, justifyContent: 'center', paddingLeft: spacing.sm},
  retryText: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.bold},
  kinds: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm},
  people: {width: 88},
});
