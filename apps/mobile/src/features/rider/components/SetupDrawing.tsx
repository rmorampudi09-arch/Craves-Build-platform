import React, {useEffect, useRef, type ReactNode} from 'react';
import {Animated, Easing} from 'react-native';
import Svg, {Circle, G, Path, Rect, Text as SvgText} from 'react-native-svg';
import {colors, font, themedStyles} from '../theme';

export type SetupId = 'location' | 'notifications' | 'lockScreen' | 'battery' | 'autostart' | 'recents' | 'overlay' | 'ring';

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
// The red ring around the button to tap glows a few times, then stays.
const PULSES = 3;

/**
 * What the phone will show for each setting (prototype v15 "Phone setup"), so the rider knows the screen before it opens:
 * the phone's own popup or settings page, with the button to tap ringed in flame red. The words are the phone's own, in
 * English as riders' phones show them; `page` is the autostart page's name on this phone family (none: the app's own page).
 */
export function SetupDrawing({id, page, newOrder, still}: {id: SetupId; page?: string; newOrder: string; still: boolean}) {
  const glow = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) {
      return undefined;
    }
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, {toValue: 0.85, duration: 1, useNativeDriver: false}),
        Animated.timing(glow, {toValue: 0, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: false}),
      ]),
      {iterations: PULSES},
    );
    pulse.start();
    return () => pulse.stop();
  }, [still, glow]);

  const ink = colors.textPrimary;
  const o = {fill: colors.surface, stroke: ink, strokeWidth: 3};
  const ln = {fill: 'none', stroke: ink, strokeWidth: 3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const};
  const hl = {fill: colors.surface, stroke: colors.flameRed, strokeWidth: 3};
  const opt = {fill: colors.muted};
  const words = (text: string, x: number, y: number, {bold = false, white = false, middle = false} = {}) => (
    <SvgText
      x={x}
      y={y}
      fill={white ? colors.white : ink}
      fontFamily={bold || white ? font.bold : font.semibold}
      fontSize={bold ? 11.5 : 10.5}
      textAnchor={middle ? 'middle' : 'start'}>
      {text}
    </SvgText>
  );
  // A ring just outside the one to tap, fading out as it glows.
  const pulseRect = (x: number, y: number, w: number, h: number, r: number) => (
    <AnimatedRect x={x - 3} y={y - 3} width={w + 6} height={h + 6} rx={r + 3} fill="none" stroke={colors.flameRed} strokeWidth={2.5} strokeOpacity={glow} />
  );
  const toggle = (x: number, y: number, on: boolean) => (
    <>
      {on ? pulseRect(x - 1, y - 1, 32, 18, 9) : null}
      <Rect x={x} y={y} width={30} height={16} rx={8} fill={on ? ink : colors.borderInteractive} />
      <Circle cx={on ? x + 22 : x + 8} cy={y + 8} r={6} fill={colors.white} />
    </>
  );
  const frame = (height: number, inner: ReactNode): [number, ReactNode] => [
    height,
    <>
      <Rect x={34} y={4} width={152} height={height - 8} rx={18} {...o} />
      {inner}
    </>,
  ];
  // The phone's popup: its icon, its question, and its buttons (the first is the one to tap).
  const dialog = (icon: ReactNode, title: string, options: string[]) =>
    frame(
      70 + options.length * 29,
      <>
        <G x={98} y={12}>
          {icon}
        </G>
        {words(title, 110, 52, {bold: true, middle: true})}
        {options.map((label, index) => {
          const y = 62 + index * 29;
          return (
            <G key={label}>
              <Rect x={48} y={y} width={124} height={24} rx={12} {...(index === 0 ? hl : opt)} />
              {index === 0 ? pulseRect(48, y, 124, 24, 12) : null}
              {words(label, 110, y + 16, {middle: true})}
            </G>
          );
        })}
      </>,
    );
  // A settings page: the app's row, then the switch to turn on.
  const switchPage = (title: string, first: string, second?: string) =>
    frame(
      150,
      <>
        {words(title, 46, 30, {bold: true})}
        <Rect x={40} y={42} width={140} height={34} rx={10} {...opt} />
        <Rect x={48} y={49} width={20} height={20} rx={6} fill={colors.flameRed} />
        {words('C', 58, 63, {white: true, middle: true})}
        {words('Craves Riders', 76, 63)}
        <Rect x={40} y={86} width={140} height={44} rx={10} {...hl} />
        {second ? (
          <>
            {words(first, 50, 104)}
            {words(second, 50, 118)}
          </>
        ) : (
          words(first, 50, 112)
        )}
        {toggle(146, 100, true)}
      </>,
    );

  const drawings: Record<SetupId, () => [number, ReactNode]> = {
    location: () =>
      dialog(
        <>
          <Path d="M20 10c0 5-5.54 10.19-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.19 4 15 4 10a8 8 0 0 1 16 0" {...ln} />
          <Circle cx={12} cy={10} r={3} {...ln} />
        </>,
        'Allow location?',
        ['While using the app', 'Only this time', "Don't allow"],
      ),
    notifications: () =>
      dialog(
        <>
          <Path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" {...ln} />
          <Path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" {...ln} />
        </>,
        'Allow notifications?',
        ['Allow', "Don't allow"],
      ),
    battery: () =>
      dialog(
        <>
          <Rect x={2} y={7} width={16} height={10} rx={2} {...ln} />
          <Path d="M22 11v2M6 11v2" {...ln} />
        </>,
        'Battery',
        ['No restrictions', 'Battery saver'],
      ),
    lockScreen: () => switchPage('Full screen notifications', 'Allow full screen', 'notifications'),
    overlay: () => switchPage('Display over other apps', 'Allow display over', 'other apps'),
    autostart: () =>
      page
        ? frame(
            150,
            <>
              {words(page, 46, 30, {bold: true})}
              {['Calculator', 'Craves Riders', 'WhatsApp'].map((name, index) => {
                const y = 42 + index * 34;
                const mine = index === 1;
                return (
                  <G key={name}>
                    <Rect x={40} y={y} width={140} height={28} rx={9} {...(mine ? hl : opt)} />
                    <Rect x={47} y={y + 6} width={16} height={16} rx={5} fill={mine ? colors.flameRed : ink} opacity={mine ? 1 : 0.22} />
                    {words(name, 69, y + 18)}
                    {toggle(146, y + 6, mine)}
                  </G>
                );
              })}
            </>,
          )
        : switchPage('Craves Riders', 'Autostart'),
    recents: () => [
      150,
      <>
        <Rect x={8} y={30} width={56} height={108} rx={10} {...o} opacity={0.5} />
        <Rect x={156} y={30} width={56} height={108} rx={10} {...o} opacity={0.5} />
        <Rect x={70} y={30} width={80} height={112} rx={12} {...o} />
        <Path d="M70 42a12 12 0 0 1 12-12h56a12 12 0 0 1 12 12v12H70z" fill={colors.flameRed} />
        {words('Craves Riders', 110, 47, {white: true, middle: true})}
        {[56, 40, 50].map((width, index) => (
          <Rect key={width} x={82} y={64 + index * 14} width={width} height={6} rx={3} fill={colors.border} />
        ))}
        <Circle cx={110} cy={15} r={12} {...hl} />
        <AnimatedCircle cx={110} cy={15} r={15} fill="none" stroke={colors.flameRed} strokeWidth={2.5} strokeOpacity={glow} />
        <G x={101} y={6} scale={0.75}>
          <Rect x={5} y={11} width={14} height={9} rx={2} {...ln} strokeWidth={3.4} />
          <Path d="M8 11V8a4 4 0 0 1 8 0v3" {...ln} strokeWidth={3.4} />
        </G>
      </>,
    ],
    ring: () => {
      // The offer's own words on the drawn phone, one word a line.
      const [top, ...rest] = newOrder.split(' ');
      return [
        150,
        <>
          <Rect x={80} y={6} width={60} height={138} rx={12} {...o} />
          <Rect x={88} y={40} width={44} height={56} rx={8} fill={colors.flameRed} />
          {words(top, 110, rest.length ? 64 : 71, {white: true, middle: true})}
          {rest.length ? words(rest.join(' '), 110, 78, {white: true, middle: true}) : null}
          <Rect x={94} y={110} width={32} height={8} rx={4} fill={colors.border} />
          <Path d="M64 52c-6 8-6 30 0 38M52 44c-10 14-10 40 0 54M156 52c6 8 6 30 0 38M168 44c10 14 10 40 0 54" {...ln} />
        </>,
      ];
    },
  };
  const [height, drawing] = drawings[id]();

  return (
    <Svg
      viewBox={`0 0 220 ${height}`}
      style={[styles.drawing, {aspectRatio: 220 / height}]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={`rider-setup-drawing-${id}`}>
      {drawing}
    </Svg>
  );
}

const styles = themedStyles(() => ({
  drawing: {width: '100%', maxWidth: 280},
}));
