import React from 'react';
import {ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {CustomerHomeStackParamList} from '../../app/navigation/types';
import {useAppSelector} from '../../app/store/hooks';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Icon} from '../../shared/components/Icon';
import {IconButton} from '../../shared/components/IconButton';
import {TerminalState} from '../../shared/components/LifecycleStates';
import {ScreenShell} from '../../shared/components/ScreenShell';
import {FoundDishRow} from './FoundDishRow';
import {MESSAGE_MAX, askCravesProblem, smartSearchApi, useAskCravesOn, type ChatMessage, type FoundDish} from './smartSearch';

interface Bubble extends ChatMessage {
  dishes?: FoundDish[];
}

/** "Ask Craves": say what you feel like in your own words and get dishes near you. The talk is gone when the screen closes. */
export function CustomerAskCravesScreen({navigation, route}: NativeStackScreenProps<CustomerHomeStackParamList, 'CustomerAskCraves'>) {
  const place = useAppSelector(state => state.customerShell.selectedLocation);
  const on = useAskCravesOn();
  const insets = useSafeAreaInsets();
  const [bubbles, setBubbles] = React.useState<Bubble[]>([]);
  const [draft, setDraft] = React.useState(route.params?.text ?? '');
  const [asking, setAsking] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const list = React.useRef<ScrollView>(null);
  const words = draft.trim();
  const blocked = !words || asking || !place || !on;

  const send = async () => {
    if (blocked || !place) {
      return;
    }
    const next: Bubble[] = [...bubbles, {role: 'USER', text: words}];
    setBubbles(next);
    setDraft('');
    setProblem(null);
    setAsking(true);
    try {
      const {reply, dishes} = await smartSearchApi.ask(next, place);
      setBubbles([...next, {role: 'ASSISTANT', text: reply, dishes}]);
    } catch (cause) {
      // The words go back into the box, so nothing has to be typed again.
      setBubbles(bubbles);
      setDraft(words);
      setProblem(askCravesProblem(cause));
    }
    setAsking(false);
  };

  return (
    <ScreenShell backgroundColor={colors.white} edges={['top']} testID="customer-ask-craves">
      <View style={styles.header}>
        <IconButton accessibilityLabel="Back" icon="arrow-left" onPress={() => navigation.goBack()} />
        <Text accessibilityRole="header" style={styles.title}>
          Ask Craves
        </Text>
      </View>
      {place ? (
        <>
          <Text style={styles.notice}>Your messages go to an AI service to find dishes. Don’t share personal details.</Text>
          <ScrollView
            contentContainerStyle={styles.chat}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => list.current?.scrollToEnd({animated: true})}
            ref={list}
            style={styles.flex}>
            {bubbles.map((bubble, index) => (
              <React.Fragment key={index}>
                <View
                  accessibilityLabel={`${bubble.role === 'USER' ? 'You' : 'Craves'}: ${bubble.text}`}
                  accessibilityLiveRegion={bubble.role === 'ASSISTANT' ? 'polite' : 'none'}
                  accessible
                  style={[styles.bubble, bubble.role === 'USER' ? styles.mine : styles.theirs]}>
                  <Text style={bubble.role === 'USER' ? styles.mineText : styles.theirsText}>{bubble.text}</Text>
                </View>
                {bubble.dishes?.length ? (
                  <View style={styles.card}>
                    {bubble.dishes.map((dish, row) => (
                      <FoundDishRow
                        dish={dish}
                        divider={row > 0}
                        key={dish.menuItemId}
                        onOpen={() => navigation.navigate('CustomerDishDetail', {menuItemId: dish.menuItemId})}
                        small
                      />
                    ))}
                  </View>
                ) : null}
              </React.Fragment>
            ))}
            {asking ? (
              <View accessibilityLabel="Looking for dishes" accessible style={[styles.bubble, styles.theirs]}>
                <ActivityIndicator color={colors.textSecondary} />
              </View>
            ) : null}
          </ScrollView>
          <View style={[styles.foot, {paddingBottom: Math.max(insets.bottom, spacing.sm)}]}>
            {problem ? (
              <Text accessibilityLiveRegion="assertive" style={styles.problem}>
                {problem}
              </Text>
            ) : null}
            <View style={styles.inputRow}>
              <TextInput
                accessibilityLabel="Message"
                autoFocus
                editable={!asking && on}
                maxLength={MESSAGE_MAX}
                multiline
                onChangeText={setDraft}
                placeholder="Ask for a dish, a mood, a diet"
                placeholderTextColor={colors.placeholder}
                style={styles.input}
                value={draft}
              />
              <Pressable
                accessibilityLabel="Send"
                accessibilityRole="button"
                accessibilityState={{busy: asking, disabled: blocked}}
                disabled={blocked}
                onPress={() => {
                  send().catch(() => undefined);
                }}
                style={[styles.send, blocked && styles.sendOff]}>
                <Icon color={colors.white} name="send" size={iconSize.md} surface={false} />
              </Pressable>
            </View>
          </View>
        </>
      ) : (
        <TerminalState
          description="Ask Craves looks for dishes near your delivery location."
          illustration="location"
          title="Choose a delivery location first"
        />
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  header: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.xs},
  title: {flex: 1, color: colors.textPrimary, fontSize: typography.hero, fontWeight: fontWeight.bold},
  notice: {paddingHorizontal: spacing.md, paddingBottom: spacing.sm, color: colors.textSecondary, fontSize: typography.small},
  chat: {gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.md},
  bubble: {maxWidth: '82%', paddingHorizontal: 14, paddingVertical: 12, borderRadius: 18},
  mine: {alignSelf: 'flex-end', borderBottomRightRadius: 4, backgroundColor: colors.flameRedAccessible},
  mineText: {color: colors.white, fontSize: typography.body},
  theirs: {alignSelf: 'flex-start', borderBottomLeftRadius: 4, backgroundColor: colors.surfaceMuted},
  theirsText: {color: colors.textPrimary, fontSize: typography.body},
  card: {borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  foot: {gap: spacing.xs, paddingHorizontal: spacing.md, paddingTop: spacing.sm, backgroundColor: colors.white},
  problem: {color: colors.flameRedAccessible, fontSize: typography.small},
  inputRow: {flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs},
  input: {
    flex: 1,
    minHeight: touchTarget.comfortable,
    maxHeight: 120,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    color: colors.textPrimary,
    fontSize: typography.body,
  },
  send: {width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: colors.flameRedAccessible},
  sendOff: {opacity: 0.45},
});
