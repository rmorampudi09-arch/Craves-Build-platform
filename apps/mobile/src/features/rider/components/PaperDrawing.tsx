import React from 'react';
import Svg, {Circle, Ellipse, G, Path, Rect, Text as SvgText} from 'react-native-svg';
import {colors, font, themedStyles} from '../theme';

/**
 * A big drawing of each paper (prototype v15 "pictures over sentences"), so a rider knows which one to photograph without
 * reading: the selfie oval, the PAN and licence cards, the RC with a bike, insurance and PUC pages, the bank passbook.
 */
export function PaperDrawing({type}: {type: string}) {
  const ink = colors.textPrimary;
  const o = {fill: colors.surface, stroke: ink, strokeWidth: 3};
  const ln = {fill: 'none', stroke: ink, strokeWidth: 3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const};
  const soft = {fill: ink, opacity: 0.22};
  const lines = (x: number, y: number, widths: number[], h = 8, gap = 16) =>
    widths.map((w, i) => <Rect key={`l${x}-${y}-${i}`} x={x} y={y + i * gap} width={w} height={h} rx={4} fill={colors.border} />);
  const person = (x: number, y: number, w: number, h: number) => (
    <G key={`p${x}`}>
      <Rect x={x} y={y} width={w} height={h} rx={6} fill={colors.muted} />
      <Circle cx={x + w / 2} cy={y + h * 0.38} r={w * 0.2} {...soft} />
      <Path
        d={`M${x + w * 0.16} ${y + h}c${w * 0.06}-${h * 0.3} ${w * 0.2}-${h * 0.38} ${w * 0.34}-${h * 0.38}s${w * 0.28} ${h * 0.08} ${w * 0.34} ${h * 0.38}z`}
        {...soft}
      />
    </G>
  );
  const label = (text: string, x: number, y: number, anchor: 'start' | 'middle' = 'start', color = colors.white) => (
    <SvgText x={x} y={y} fill={color} fontFamily={font.bold} fontSize={11} letterSpacing={0.9} textAnchor={anchor}>
      {text}
    </SvgText>
  );
  const card = (title: string, inner: React.ReactNode) => (
    <>
      <Rect x={6} y={6} width={208} height={128} rx={14} {...o} />
      <Path d="M6 20a14 14 0 0 1 14-14h180a14 14 0 0 1 14 14v18H6z" fill={colors.flameRed} />
      {label(title, 20, 27)}
      {inner}
    </>
  );
  const page = (title: string, badge: React.ReactNode) => (
    <>
      <Rect x={58} y={4} width={104} height={132} rx={10} {...o} />
      <Path d="M58 14a10 10 0 0 1 10-10h84a10 10 0 0 1 10 10v16H58z" fill={colors.flameRed} />
      {label(title, 110, 22, 'middle')}
      {lines(72, 42, [76, 60, 70, 48], 7, 14)}
      {badge}
    </>
  );

  const drawings: Record<string, React.ReactNode> = {
    SELFIE: (
      <>
        <Ellipse cx={110} cy={70} rx={48} ry={62} {...ln} strokeDasharray="9 8" />
        <Circle cx={110} cy={58} r={22} {...soft} />
        <Path d="M74 126c5-22 19-32 36-32s31 10 36 32z" {...soft} />
      </>
    ),
    PAN: card('INCOME TAX · PAN', [
      ...lines(20, 52, [110, 84, 96]),
      <Rect key="pan-no" x={20} y={102} width={74} height={14} rx={4} fill={colors.border} />,
      person(150, 50, 50, 66),
    ]),
    DL: card('DRIVING LICENCE', [person(20, 50, 50, 66), ...lines(84, 54, [104, 80, 94, 58])]),
    RC: card('REGISTRATION', [
      <G key="bike" x={14} y={48} scale={1.05}>
        <Circle cx={14} cy={46} r={7} {...ln} />
        <Circle cx={50} cy={46} r={7} {...ln} />
        <Path d="M21 46h22M40 46l-6-20h-8M34 26h8l4 12M14 39l6-11h12M40 20h6" {...ln} />
      </G>,
      ...lines(92, 54, [100, 76, 92, 56]),
    ]),
    INSURANCE: page(
      'INSURANCE',
      <>
        <Path d="M110 96l15 6v11c0 9-6 15-15 18-9-3-15-9-15-18v-11z" {...ln} />
        <Path d="m104 113 4 4 8-9" {...ln} />
      </>,
    ),
    PUC: page('PUC', <Path d="M98 128c0-17 11-28 28-28 0 17-11 28-28 28zM98 128l13-13" {...ln} />),
    BANK: (
      <>
        <Rect x={50} y={6} width={120} height={128} rx={10} {...o} />
        <Path d="M60 6h12v128H60a10 10 0 0 1-10-10V16A10 10 0 0 1 60 6z" fill={colors.flameRed} />
        {lines(86, 22, [68, 52, 60], 7, 14)}
        <Path d="M86 86l34-16 34 16zM90 104h60M95 90v12M107 90v12M120 90v12M133 90v12M145 90v12" {...ln} />
        {label('PASSBOOK', 120, 124, 'middle', ink)}
      </>
    ),
  };

  return (
    <Svg viewBox="0 0 220 140" style={styles.drawing} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {drawings[type] ?? page(type.slice(0, 12), null)}
    </Svg>
  );
}

const styles = themedStyles(() => ({
  drawing: {width: '100%', maxWidth: 280, aspectRatio: 220 / 140},
}));
