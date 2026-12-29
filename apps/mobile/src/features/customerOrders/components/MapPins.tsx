import React, {memo, type ReactNode} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import Svg, {G, Path} from 'react-native-svg';
import {colors, iconSize} from '../../../design/tokens';
import {iosType, iosWeight} from '../../../design/iosType';
import {ScooterRider} from '../../../shared/components/EmptyIllustration';
import {CustomerChefFace} from '../../customerShell/components/CustomerChefFace';

const PIN = 'M24 56C19 47 2 39 2 24a22 22 0 1 1 44 0c0 15-17 23-22 32Z';
/** From the top of a pin's view down to its tip, which stands on the place. */
export const PIN_TIP = 57;
/** The outer shapes of ScooterRider, drawn thick and white behind it so the bike reads on any map colour. */
const BIKE_EDGE =
  'M172 116 L178 152 M55 152a17 17 0 1 0 34 0a17 17 0 1 0 -34 0Z M161 152a17 17 0 1 0 34 0a17 17 0 1 0 -34 0Z M44 132 C44 120 52 112 66 112 L122 112 C128 112 130 118 128 124 L124 138 L150 138 L160 98 C162 90 172 88 176 94 C180 100 178 112 174 122 C170 132 166 142 158 148 L95 148 A23 23 0 0 0 49 148 L44 142 Z M160 148 C160 136 170 128 182 130 C190 131 196 138 197 146 L191 146 C189 140 185 137 180 137 C172 137 167 142 166 148 Z M84 112 C84 105 88 102 94 102 H120 C126 102 129 106 127 112 Z M36 110 H88 M46 110 L54 124 M38 60h48v50h-48Z M96 92 L128 96 C135 97 138 101 137 108 L136 134 H127 L126 110 L98 108 C92 107 90 96 96 92 Z M94 68 C100 62 114 62 120 68 L126 92 C127 98 122 102 116 102 H98 C92 102 89 98 90 92 Z M112 72 L148 64 C152 63 154 70 150 72 L118 84 C112 86 108 76 112 72 Z M147 71 L157 70 M168 90 L167 76 M165 64 L161 53 M156 64h28v12h-28Z M155.5 50a4.5 3.5 0 1 0 9 0a4.5 3.5 0 1 0 -9 0Z M94 48 C94 36 102 30 112 30 C123 30 130 38 130 48 C130 56 126 60 120 60 H100 C96 60 94 56 94 48 Z';
/** The brand lettering traced from craves-approved-logo.png, 100 units wide around 0,0. */
export const CRAVES_LETTERS =
  'M-37.6 -11.6L-40.6 -11.4L-42.3 -11L-44.2 -10L-45.9 -8.8L-47.6 -6.9L-48.7 -5.2L-49.5 -3.1L-50 -0.9L-50 2.4L-49.6 4.1L-49 5.9L-48.2 7.4L-46.4 9.5L-44.7 10.8L-43 11.5L-41.2 12L-37.6 12L-35.8 11.5L-34 10.6L-34.6 4.4L-37.9 5.4L-40 5.2L-41.2 4.8L-42 4.1L-42.7 3.1L-43.2 1.8L-43.3 -0.3L-43 -1.9L-42.2 -3.3L-41.3 -4.1L-39.9 -4.8L-38.6 -5L-37 -4.8L-35.3 -4.2L-34.9 -4.2L-34.9 -5.9L-34.4 -10.8L-35.6 -11.3ZM-31.7 -11.6L-31.4 12.1L-25.4 12.1L-25.4 4.4L-21.2 12L-16.9 11.5L-16.3 8.2L-18.7 4.6L-19.9 2.6L-18.5 1.9L-17.1 0.6L-16.3 -0.4L-15.7 -1.9L-15.4 -3.4L-15.4 -5L-15.7 -6.7L-16.5 -8.5L-17.1 -9.3L-18.3 -10.3L-19.9 -11.1L-21.6 -11.6L-22.8 -11.7ZM-25.3 -6.2L-23.6 -6.2L-22.3 -5.6L-21.7 -4.8L-21.5 -4.2L-21.7 -2.8L-22.2 -2L-23.1 -1.3L-24.1 -1L-25.4 -1ZM-9.4 -11.9L-15.4 12.9L-9.6 13.3L-9.4 13.1L-8.3 7.3L-7.9 6.7L-3.7 6.7L-2.5 12.2L3.8 11.9L3.8 11.5L1 0.8L-2.1 -11.7L-2.3 -11.9ZM-5.8 -4L-4.6 1.5L-4.6 2.1L-7.1 2ZM0.9 -13.2L1.8 -8.9L7 12.1L7.2 12.3L14.1 12.3L20 -12.9L13.7 -13.1L10.6 2.6L7.3 -13.1L7.1 -13.3ZM21.4 -11.7L21.2 -7.6L20.9 11.8L33.3 11.9L33.4 5.8L27.1 5.7L27 2.4L32.7 2.3L32.7 -2.8L27.2 -2.9L27.1 -5.8L27.2 -5.9L33.5 -5.9L33.6 -11.5ZM45.3 -12.1L42.3 -12.1L40.4 -11.6L38.2 -10.3L36.9 -9L36.2 -7.9L35.6 -6L35.5 -4.2L35.8 -2.5L36.4 -1L38 0.8L41.6 3L42.6 4L42.4 5.3L41.5 6L40 6.2L36.8 5.2L36.3 5.3L36.1 11.2L36.3 11.4L40.2 12.3L42.4 12.3L44.5 11.9L46.4 10.9L47.7 9.9L48.7 8.7L49.4 7.7L50 5.4L50 3.7L49.4 1.5L48.7 0.5L47.4 -0.8L43.5 -3.3L42.5 -4.5L42.5 -5.2L42.7 -5.8L43.6 -6.4L45.5 -6.4L47.5 -5.6L47.9 -5.6L47.9 -11.2L47.7 -11.4Z';

function NamedPin({color, name, children}: {color: string; name?: string | null; children: ReactNode}) {
  return (
    <View collapsable={false} style={styles.named}>
      <View style={styles.pin}>
        <Svg width={48} height={60} viewBox="0 0 48 60" style={StyleSheet.absoluteFill}>
          <Path d={PIN} fill="rgba(38,26,21,0.18)" transform="translate(0 2.5)" />
          <Path d={PIN} fill={color} stroke={colors.white} strokeWidth={2.5} />
        </Svg>
        {children}
      </View>
      {name ? (
        <View style={styles.chip}>
          <Text
            maxFontSizeMultiplier={1.3}
            numberOfLines={1}
            style={[iosType.footnote, iosWeight.semibold, styles.name]}>
            {name}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** The rider moves many times a second, so everything that stands still is drawn once. */
export const KitchenPin = memo(function KitchenPinView({name, photoUrl}: {name?: string; photoUrl?: string | null}) {
  return (
    <NamedPin color={colors.flameRed} name={name}>
      <View style={styles.face}>
        <CustomerChefFace
          url={photoUrl}
          fallback={<MaterialDesignIcons name="chef-hat" size={iconSize.md} color={colors.flameRed} />}
        />
      </View>
    </NamedPin>
  );
});

export const HomePin = memo(function HomePinView({name}: {name?: string | null}) {
  return (
    <NamedPin color={colors.espresso} name={name}>
      <View style={styles.house}>
        <MaterialDesignIcons name="home-variant" size={iconSize.md} color={colors.white} />
      </View>
    </NamedPin>
  );
});

export const RiderBike = memo(function RiderBikeView({facingLeft}: {facingLeft: boolean}) {
  return (
    <View
      accessible
      accessibilityLabel="Rider"
      collapsable={false}
      style={[styles.bike, facingLeft && styles.facingLeft]}>
      <Svg width={72} height={59} viewBox="8 14 206 168">
        <Path
          d={BIKE_EDGE}
          fill={colors.white}
          stroke={colors.white}
          strokeWidth={16}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <G>
          <ScooterRider
            boxMark={
              // The whole bike is mirrored when it rides left; mirroring the letters back keeps them readable.
              <Path
                d={CRAVES_LETTERS}
                fill={colors.flameRed}
                transform={`translate(62 93) scale(${facingLeft ? -0.42 : 0.42} 0.42)`}
              />
            }
          />
        </G>
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  named: {alignItems: 'center'},
  pin: {width: 48, height: 60},
  face: {
    position: 'absolute',
    left: 5,
    top: 5,
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
    overflow: 'hidden',
    backgroundColor: colors.creamDeep,
  },
  house: {position: 'absolute', left: 0, right: 0, top: 12, alignItems: 'center'},
  chip: {
    maxWidth: 150,
    minHeight: 26,
    justifyContent: 'center',
    marginTop: 2,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: colors.white,
    shadowColor: colors.espresso,
    shadowOffset: {width: 0, height: 2},
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 3,
  },
  name: {color: colors.textPrimary},
  bike: {width: 72, height: 59},
  facingLeft: {transform: [{scaleX: -1}]},
});
