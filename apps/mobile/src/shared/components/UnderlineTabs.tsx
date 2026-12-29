import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {borderWidth, colors, fontWeight, radius, spacing, textDefaults, typography} from '../../design/tokens';

export interface UnderlineTab<K extends string> {
  key: K;
  label: string;
  /** A small red number after the label; hidden when 0 or missing. */
  count?: number;
  accessibilityLabel?: string;
}

export interface UnderlineTabsProps<K extends string> {
  tabs: readonly UnderlineTab<K>[];
  selected: K;
  onSelect: (key: K) => void;
  /** true: equal-width tabs (two or three sections). false: tabs spread across the row and scroll sideways when they do not fit. */
  fill?: boolean;
  accessibilityLabel?: string;
}

/** How much of the tab before the chosen one stays visible. */
const PEEK = 48;

/** Section tabs with a red underline under the chosen one, the same on the customer and chef sides. */
export function UnderlineTabs<K extends string>({tabs, selected, onSelect, fill = false, accessibilityLabel}: UnderlineTabsProps<K>) {
  const scroller = React.useRef<ScrollView>(null);
  const tabStarts = React.useRef<Partial<Record<K, number>>>({});
  // A chosen tab that is partly off the edge slides into view, with its neighbour still peeking.
  const showTab = React.useCallback((key: K) => {
    const start = tabStarts.current[key];
    if (start !== undefined) scroller.current?.scrollTo({x: Math.max(0, start - PEEK), animated: true});
  }, []);
  React.useEffect(() => showTab(selected), [selected, showTab]);
  const items = tabs.map(tab => {
    const on = tab.key === selected;
    return (
      <Pressable
        accessibilityLabel={tab.accessibilityLabel ?? tab.label}
        accessibilityRole="tab"
        accessibilityState={{selected: on}}
        key={tab.key}
        onLayout={event => {
          tabStarts.current[tab.key] = event.nativeEvent.layout.x;
          if (on) showTab(tab.key);
        }}
        onPress={() => onSelect(tab.key)}
        style={[styles.tab, fill && styles.fillTab, on && styles.tabOn]}>
        <Text
          allowFontScaling={textDefaults.allowFontScaling}
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={[styles.label, fill && styles.fillLabel, on && styles.labelOn]}>
          {tab.label}
        </Text>
        {tab.count ? (
          <View style={styles.badge}>
            <Text allowFontScaling={false} style={styles.badgeText}>
              {tab.count > 99 ? '99+' : tab.count}
            </Text>
          </View>
        ) : null}
      </Pressable>
    );
  });
  if (fill) {
    return (
      <View accessibilityLabel={accessibilityLabel} accessibilityRole="tablist" style={[styles.bar, styles.row]}>
        {items}
      </View>
    );
  }
  return (
    <View style={styles.bar}>
      <ScrollView
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="tablist"
        contentContainerStyle={[styles.row, styles.spread]}
        horizontal
        keyboardShouldPersistTaps="handled"
        ref={scroller}
        showsHorizontalScrollIndicator={false}>
        {items}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row'},
  bar: {
    backgroundColor: colors.white,
    borderBottomWidth: borderWidth.standard,
    borderBottomColor: colors.border,
  },
  spread: {flexGrow: 1, justifyContent: 'space-between', gap: spacing.xs, paddingHorizontal: spacing.md},
  tab: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xxs,
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
    marginBottom: -borderWidth.standard,
  },
  fillTab: {flex: 1},
  tabOn: {borderBottomColor: colors.flameRedAccessible},
  label: {color: colors.textSecondary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  fillLabel: {fontSize: typography.body},
  labelOn: {color: colors.flameRedAccessible, fontWeight: fontWeight.bold},
  badge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.flameRedAccessible,
  },
  badgeText: {color: colors.white, fontSize: typography.tiny, fontWeight: fontWeight.bold},
});
