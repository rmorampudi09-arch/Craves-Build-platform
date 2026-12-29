import React, {useRef, useState} from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {BlurTargetView} from 'expo-blur';
import Svg, {Defs, LinearGradient, Rect, Stop} from 'react-native-svg';
import {useQuery} from '@tanstack/react-query';
import {colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../../design/tokens';
import {Icon} from '../../../shared/components/Icon';
import {LiquidGlassSurface} from '../../../shared/components/LiquidGlassSurface';
import {KITCHEN_OFFLINE_LABEL, type HomeKitchenCardModel} from '../../chefDiscovery/chefDiscoveryPresentation';
import {CustomerChefFace} from '../../customerShell/components/CustomerChefFace';
import {CustomerFavoriteHeartButton} from '../../favorites/components/CustomerFavoriteHeartButton';
import {PUBLIC_KITCHEN_REVIEWS_AVAILABLE, publicKitchenReviewApi} from '../../kitchenProfile/api/publicKitchenReviewApi';

const SCRIM_HEIGHT = 112;

/** A kitchen on Home: one big photo. A closed kitchen has one line instead of rating, time and price. */
export function HomeKitchenCard({
  kitchen,
  favorite,
  favoritePending,
  onFavorite,
  onPress,
}: {
  kitchen: HomeKitchenCardModel;
  favorite: boolean;
  favoritePending: boolean;
  onFavorite: (kitchenId: string) => void;
  onPress: (kitchenId: string) => void;
}) {
  const photoTarget = useRef<View | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const review = useQuery({
    queryKey: ['public-kitchen-review-summary', kitchen.kitchenId] as const,
    queryFn: ({signal}) => publicKitchenReviewApi.getSummary(kitchen.kitchenId, signal),
    enabled: PUBLIC_KITCHEN_REVIEWS_AVAILABLE && kitchen.live,
    staleTime: 60_000,
    retry: 1,
  }).data;
  const average = review && review.reviewCount > 0 ? review.overallAverage : null;
  const facts = [average === null ? 'New' : average.toFixed(1), kitchen.preparationTimeLabel].filter(Boolean).join(' · ');

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityLabel={kitchen.live ? `Open ${kitchen.kitchenName}` : `Open ${kitchen.kitchenName}, not available right now`}
        accessibilityRole="button"
        onPress={() => onPress(kitchen.kitchenId)}
        style={({pressed}) => pressed && styles.pressed}>
        <View style={styles.photo}>
          <BlurTargetView ref={photoTarget} style={StyleSheet.absoluteFill}>
            {kitchen.imageUrl && kitchen.imageUrl !== failedUrl ? (
              <Image
                accessibilityIgnoresInvertColors
                onError={() => setFailedUrl(kitchen.imageUrl)}
                resizeMode="cover"
                source={{uri: kitchen.imageUrl}}
                style={styles.fill}
              />
            ) : (
              <View style={styles.noPhoto} />
            )}
          </BlurTargetView>

          {/* A dark fade under the name keeps white text readable on any photo. */}
          <Svg pointerEvents="none" width="100%" height={SCRIM_HEIGHT} style={styles.scrim}>
            <Defs>
              <LinearGradient id="homeKitchenScrim" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={colors.ink} stopOpacity={0} />
                <Stop offset="1" stopColor={colors.ink} stopOpacity={0.72} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height={SCRIM_HEIGHT} fill="url(#homeKitchenScrim)" />
          </Svg>

          <View pointerEvents="none" style={styles.face}>
            <CustomerChefFace
              url={kitchen.chefPhotoUrl}
              fallback={<Icon name="chef" size={iconSize.sm} color={colors.espressoBrown} surface={false} />}
            />
          </View>

          <View pointerEvents="none" style={styles.overlay}>
            <Text maxFontSizeMultiplier={1.3} numberOfLines={2} style={styles.name}>
              {kitchen.kitchenName}
            </Text>
            <View style={styles.facts}>
              {kitchen.live ? <Icon name="star" size={iconSize.xs} color="#FFC928" surface={false} /> : null}
              <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={styles.factsText}>
                {kitchen.live ? facts : KITCHEN_OFFLINE_LABEL}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.body}>
          <Text numberOfLines={1} style={styles.biography}>
            {kitchen.biography}
          </Text>
          {kitchen.startingPriceLabel ? (
            <Text numberOfLines={1} style={styles.price}>
              {kitchen.startingPriceLabel}
            </Text>
          ) : null}
        </View>
      </Pressable>

      {/* Sibling of the card button so TalkBack can still reach it. */}
      <LiquidGlassSurface appearance="home" blurTarget={photoTarget} style={styles.heartGlass}>
        <CustomerFavoriteHeartButton
          favorite={favorite}
          inactiveColor={colors.white}
          itemLabel={kitchen.kitchenName}
          onToggle={() => onFavorite(kitchen.kitchenId)}
          pending={favoritePending}
          style={styles.heart}
        />
      </LiquidGlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.lg,
  },
  pressed: {
    opacity: 0.88,
  },
  photo: {
    aspectRatio: 358 / 196,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
  },
  fill: {
    width: '100%',
    height: '100%',
  },
  // Dark, so the white name and heart over it stay readable.
  noPhoto: {
    flex: 1,
    backgroundColor: '#8A6F62',
  },
  scrim: {
    position: 'absolute',
    left: 0,
    bottom: 0,
  },
  face: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.sm,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
  },
  overlay: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: spacing.sm,
  },
  name: {
    color: colors.white,
    fontSize: typography.heading,
    fontWeight: fontWeight.bold,
  },
  facts: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    marginTop: 2,
  },
  factsText: {
    flexShrink: 1,
    color: colors.white,
    fontSize: typography.small,
    fontWeight: fontWeight.medium,
  },
  body: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingTop: spacing.xs,
  },
  biography: {
    flex: 1,
    minWidth: 0,
    color: colors.textSecondary,
    fontSize: typography.small,
  },
  price: {
    flexShrink: 0,
    color: colors.flameRedAccessible,
    fontSize: typography.small,
    fontWeight: fontWeight.bold,
  },
  heartGlass: {
    position: 'absolute',
    top: spacing.xs,
    right: spacing.xs,
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  heart: {
    width: '100%',
    height: '100%',
    backgroundColor: 'transparent',
  },
});
