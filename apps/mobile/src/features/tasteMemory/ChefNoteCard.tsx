import React from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Button} from '../../shared/components/Button';
import {Icon} from '../../shared/components/Icon';
import {ChefSheet} from '../chefShell/components/ui/ChefSheet';
import {NOTE_MAX, tasteMemoryApi} from './tasteMemory';

/** The note box with its "16 / 200" count, on Your taste and in the cart's note sheet. */
export function ChefNoteInput({value, onChange, disabled = false}: {value: string; onChange: (note: string) => void; disabled?: boolean}) {
  return (
    <View style={styles.inputStack}>
      <TextInput
        accessibilityLabel="Note for the chef"
        editable={!disabled}
        maxLength={NOTE_MAX}
        multiline
        onChangeText={onChange}
        placeholder="For example, less salt please"
        placeholderTextColor={colors.placeholder}
        style={styles.input}
        textAlignVertical="top"
        value={value}
      />
      <Text accessibilityLabel={`${value.length} of ${NOTE_MAX} letters used`} style={styles.count}>
        {value.length} / {NOTE_MAX}
      </Text>
    </View>
  );
}

/**
 * The note that goes with this order. It starts from the one kept in Your taste; changing it here changes this order
 * only. Shown while the server offers Your taste.
 */
export function useChefNote() {
  const available = useAdvancedFeature('taste-memory');
  const [note, setNote] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState('');
  React.useEffect(() => {
    if (!available) {
      return undefined;
    }
    let live = true;
    tasteMemoryApi.profile().then(
      profile => live && setSaved(profile.note),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [available]);
  return {available, note: available ? note ?? saved : '', setNote};
}

/** "Note for the chef" in the cart, with a sheet to write it. */
export function ChefNoteCard({note, onChange}: {note: string; onChange: (note: string) => void}) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const open = () => setDraft(note);
  return (
    <>
      <Pressable
        accessibilityLabel={note ? `Note for the chef: ${note}. Change` : 'Add a note for the chef'}
        accessibilityRole="button"
        onPress={open}
        style={({pressed}) => [styles.card, pressed && styles.pressed]}>
        <Icon color={colors.flameRedAccessible} name="edit" size={iconSize.md} surface={false} />
        <View style={styles.copy}>
          <Text style={styles.title}>Note for the chef</Text>
          <Text numberOfLines={3} style={styles.note}>
            {note || 'Less salt, no onion, anything the chef should know'}
          </Text>
        </View>
        <Text style={styles.action}>{note ? 'Change' : 'Add'}</Text>
      </Pressable>
      <ChefSheet
        footer={
          <Button
            label="Save note"
            onPress={() => {
              onChange((draft ?? '').trim());
              setDraft(null);
            }}
          />
        }
        onClose={() => setDraft(null)}
        title="Note for the chef"
        visible={draft !== null}>
        <Text style={styles.note}>The chef sees it with this order.</Text>
        <ChefNoteInput onChange={setDraft} value={draft ?? ''} />
      </ChefSheet>
    </>
  );
}

const styles = StyleSheet.create({
  inputStack: {gap: spacing.xs},
  input: {
    minHeight: 96,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
    color: colors.textPrimary,
    fontSize: typography.body,
  },
  count: {alignSelf: 'flex-end', color: colors.textSecondary, fontSize: typography.small},
  card: {
    minHeight: touchTarget.comfortable,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  pressed: {backgroundColor: colors.surfaceMuted},
  copy: {flex: 1, minWidth: 0, gap: 2},
  title: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  note: {color: colors.textSecondary, fontSize: typography.small},
  action: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.bold},
});
