import React from 'react';
import {StyleSheet, View, useWindowDimensions, type DimensionValue} from 'react-native';
import {PAGE_MAX_WIDTH, cardColumns, pageMargin} from '../../design/responsive';
import {colors, spacing} from '../../design/tokens';

/** Free space on each side of a page column; 0 on phones. */
export function usePageMargin(): number {
  return pageMargin(useWindowDimensions().width);
}

/** The width a page really has: the window on phones, the centred column on wide screens. */
export function usePageWidth(): number {
  return Math.min(useWindowDimensions().width, PAGE_MAX_WIDTH);
}

/** Cards side by side in a feed: 1 on phones, 2 on tablets, 3 on very wide screens. */
export function useCardColumns(): number {
  return cardColumns(useWindowDimensions().width);
}

/** Keeps a page in a centred column on wide screens, so forms and rows do not stretch edge to edge. */
export function PageColumn({children}: {children: React.ReactNode}) {
  return <View style={[styles.column, {paddingHorizontal: usePageMargin()}]}>{children}</View>;
}

/** Navigator `screenLayout` for stacks whose pages all sit in the column. */
export function pageColumnLayout({children}: {children: React.ReactElement}) {
  return <PageColumn>{children}</PageColumn>;
}

/** One card of a feed row. Rows with more than one card need `wideLayout.cardRow`. */
export function CardCell({columns, children}: {columns: number; children: React.ReactNode}) {
  return (
    <View style={{width: `${100 / columns}%` as DimensionValue, paddingHorizontal: columns === 1 ? spacing.md : spacing.xs}}>
      {children}
    </View>
  );
}

export const wideLayout = StyleSheet.create({
  cardRow: {flexDirection: 'row', paddingHorizontal: spacing.xs},
  /** Bottom sheets and the floating menu bar. */
  capped: {width: '100%', maxWidth: PAGE_MAX_WIDTH, alignSelf: 'center'},
});

const styles = StyleSheet.create({
  column: {flex: 1, backgroundColor: colors.white},
});
