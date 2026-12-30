import React from 'react';
import {Modal, ScrollView, StyleSheet, Text, View} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {toAppApiError} from '../../core/http/apiError';
import {borderWidth, colors, fontWeight, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Button} from '../../shared/components/Button';
import {IconButton} from '../../shared/components/IconButton';
import {KeyboardSpace} from '../../shared/components/KeyboardSpace';
import {LoadingIndicator} from '../../shared/components/LoadingIndicator';
import {usePageMargin} from '../../shared/components/WideLayout';

const FAILED = "That didn't work. Check your connection and try again.";

/** Reads once and again on `reload`. `load` must be the same function between draws. `data` is undefined until the first answer. */
export function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = React.useState<T | undefined>(undefined);
  const [failed, setFailed] = React.useState(false);
  const latest = React.useRef(0);
  const reload = React.useCallback(() => {
    const mine = ++latest.current;
    setFailed(false);
    load().then(
      loaded => mine === latest.current && setData(loaded),
      () => mine === latest.current && setFailed(true),
    );
  }, [load]);
  React.useEffect(reload, [reload]);
  return {data, setData, failed, reload};
}

/** Our words for a known refusal, else the server's own reason, else `fallback`. */
export function failureText(failure: unknown, fallback: string, reasons: Record<string, string> = {}): string {
  const error = toAppApiError(failure);
  return reasons[error.code] ?? (([403, 409, 422].includes(error.status ?? 0) && error.backendMessage) || fallback);
}

/** One action at a time, with its error text. */
export function useAction(reasons?: Record<string, string>) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const run = (action: () => Promise<void>, fallback = FAILED) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError('');
    action()
      .catch(failure => setError(failureText(failure, fallback, reasons)))
      .finally(() => setBusy(false));
  };
  return {busy, error, setError, run};
}

/** A page over the app. Keep one of these while its content changes, or the page slides in again. */
export function FullPage({title, closes, onBack, children}: {title: string; closes: boolean; onBack: () => void; children: React.ReactNode}) {
  const insets = useSafeAreaInsets();
  const pageMargin = usePageMargin();
  return (
    <Modal animationType="slide" onRequestClose={onBack} visible>
      <KeyboardSpace style={[styles.root, {paddingTop: insets.top, paddingHorizontal: pageMargin}]}>
        <View style={styles.header}>
          <IconButton accessibilityLabel={closes ? 'Close' : 'Back'} icon={closes ? 'close' : 'arrow-left'} leaves onPress={onBack} />
          <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
        </View>
        {children}
      </KeyboardSpace>
    </Modal>
  );
}

export function PageBody({children}: {children: React.ReactNode}) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      contentContainerStyle={[styles.body, {paddingBottom: insets.bottom + spacing.xl}]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      style={styles.flex}>
      {children}
    </ScrollView>
  );
}

/** The page's main buttons, always in reach under the content, with what went wrong right above them. */
export function PageFooter({children, error}: {children: React.ReactNode; error: string}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.footer, {paddingBottom: Math.max(insets.bottom, spacing.sm)}]}>
      <ErrorText text={error} />
      <View style={styles.footerButtons}>{children}</View>
    </View>
  );
}

/** What a page shows instead of its content: loading, or a message with "Try again" when it can be tried again. */
export function PageState({text, onRetry}: {text?: string; onRetry?: () => void}) {
  return (
    <View style={styles.state}>
      {text ? <Text accessibilityLiveRegion="polite" style={styles.stateText}>{text}</Text> : <LoadingIndicator size="large" />}
      {onRetry ? <Button label="Try again" onPress={onRetry} variant="outline" /> : null}
    </View>
  );
}

export function ErrorText({text}: {text: string}) {
  return text ? <Text accessibilityRole="alert" style={styles.error}>{text}</Text> : null;
}

/** The other side's own words. */
export const Quote = ({text}: {text: string}) => (
  <View style={pageStyles.box}>
    <Text style={pageStyles.muted}>“{text}”</Text>
  </View>
);

export function CopyButton({text, style}: {text: string; style?: React.ComponentProps<typeof Button>['style']}) {
  const [copied, setCopied] = React.useState(false);
  return (
    <Button
      accessibilityLabel={copied ? 'Copied' : 'Copy the code'}
      label={copied ? 'Copied' : 'Copy'}
      onPress={() => {
        Clipboard.setStringAsync(text).then(() => setCopied(true), () => undefined);
      }}
      style={style}
      variant="outline"
    />
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: colors.white},
  flex: {flex: 1},
  header: {minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.xs},
  title: {flex: 1, color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  body: {gap: spacing.md, paddingHorizontal: spacing.md, paddingTop: spacing.xs},
  footerButtons: {flexDirection: 'row', gap: spacing.xs},
  footer: {
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: borderWidth.standard,
    borderTopColor: colors.border,
    backgroundColor: colors.white,
  },
  state: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl},
  stateText: {color: colors.textSecondary, fontSize: typography.body, textAlign: 'center'},
  error: {color: colors.error, fontSize: typography.small},
});

/** The look the party, team meals and partner offer pages share. */
export const pageStyles = StyleSheet.create({
  flex: {flex: 1, minWidth: 0},
  group: {gap: spacing.xs},
  card: {borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  padded: {gap: spacing.sm, padding: spacing.md},
  box: {gap: spacing.xxs, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceMuted},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  listRow: {minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm},
  divider: {borderTopWidth: borderWidth.standard, borderTopColor: colors.border},
  pressed: {opacity: 0.7},
  section: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  strong: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.semibold},
  text: {color: colors.textPrimary, fontSize: typography.small},
  muted: {color: colors.textSecondary, fontSize: typography.small, lineHeight: 20},
  total: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  label: {color: colors.textSecondary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  input: {
    minHeight: touchTarget.minimum,
    paddingHorizontal: spacing.sm,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    color: colors.textPrimary,
    fontSize: typography.body,
  },
  notes: {minHeight: 88, paddingVertical: spacing.sm, textAlignVertical: 'top'},
});
