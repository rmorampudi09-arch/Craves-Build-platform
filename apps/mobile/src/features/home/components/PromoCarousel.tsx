import React, {useEffect, useMemo, useRef} from 'react';
import {
  Animated,
  Easing,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {useNavigation, useIsFocused} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {CustomerHomeStackParamList} from '../../../app/navigation/types';
import {radius, spacing} from '../../../design/tokens';
import {useReducedMotionPreference} from '../../../design/reducedMotion';
import {useHomeBannersQuery} from '../query/homeBannerQueries';
import type {HomeBanner} from '../api/homeBannerApi';

export const PROMO_AUTO_ADVANCE_MS = 4_000;
const PROMO_SLIDE_MS = 650;

type HomeNavigation = NativeStackNavigationProp<
  CustomerHomeStackParamList,
  'CustomerHomeRoot'
>;

export function PromoCarousel({
  banners,
  active,
  width,
  onPress,
}: {
  banners: HomeBanner[];
  active: boolean;
  width: number;
  onPress: () => void;
}) {
  const listRef = useRef<FlatList<HomeBanner>>(null);
  const activeIndexRef = useRef(0);
  const isDraggingRef = useRef(false);
  // A manual swipe gets a full interval on its slide before auto-advance resumes.
  const lastSwipeAtRef = useRef(0);
  const reduceMotion = useReducedMotionPreference();
  // Drives the list offset frame by frame: a slower, eased slide than the default scroll.
  const offset = useRef(new Animated.Value(0)).current;
  // The first banner repeats at the end, so the last one slides forward into it.
  const slides = useMemo(
    () => (banners.length > 1 ? [...banners, banners[0]] : banners),
    [banners],
  );

  useEffect(() => {
    const id = offset.addListener(({value}) =>
      listRef.current?.scrollToOffset({offset: value, animated: false}),
    );
    return () => offset.removeListener(id);
  }, [offset]);

  useEffect(() => {
    if (!active || width <= 0 || banners.length < 2) return undefined;
    const interval = setInterval(() => {
      if (
        isDraggingRef.current ||
        Date.now() - lastSwipeAtRef.current < PROMO_AUTO_ADVANCE_MS
      ) {
        return;
      }
      const from = activeIndexRef.current;
      const nextIndex = (from + 1) % banners.length;
      activeIndexRef.current = nextIndex;
      offset.setValue(from * width);
      Animated.timing(offset, {
        toValue: (from + 1) * width,
        duration: reduceMotion ? 0 : PROMO_SLIDE_MS,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: false,
      }).start(({finished}) => {
        if (finished && nextIndex === 0) offset.setValue(0);
      });
    }, PROMO_AUTO_ADVANCE_MS);
    return () => {
      clearInterval(interval);
      offset.stopAnimation();
      offset.setValue(activeIndexRef.current * width);
    };
  }, [active, banners.length, offset, reduceMotion, width]);

  const handleMomentumScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    // Auto-advance tracks its own position; only a drag updates it here.
    if (width <= 0 || !isDraggingRef.current) return;
    const landed = Math.max(
      0,
      Math.round(event.nativeEvent.contentOffset.x / width),
    );
    const nextIndex = landed >= banners.length ? 0 : landed;
    if (landed >= banners.length) {
      listRef.current?.scrollToOffset({offset: 0, animated: false});
    }
    lastSwipeAtRef.current = Date.now();
    isDraggingRef.current = false;
    activeIndexRef.current = nextIndex;
  };

  return (
    <View style={styles.promoCarousel}>
      <FlatList
        ref={listRef}
        data={slides}
        horizontal
        pagingEnabled
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        keyExtractor={(item, index) =>
          index === banners.length ? `${item.id}:loop` : item.id
        }
        getItemLayout={(_, index) => ({
          length: width,
          offset: width * index,
          index,
        })}
        onScrollBeginDrag={() => {
          offset.stopAnimation();
          isDraggingRef.current = true;
        }}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        renderItem={({item, index}) => (
          <Pressable
            accessibilityLabel={item.label}
            accessibilityRole="button"
            accessibilityElementsHidden={index === banners.length}
            importantForAccessibility={
              index === banners.length ? 'no-hide-descendants' : 'auto'
            }
            onPress={onPress}
            style={[styles.bannerSlide, {width}]}>
            <Image
              accessible
              accessibilityIgnoresInvertColors
              source={{uri: item.imageUrl}}
              resizeMode="cover"
              style={styles.bannerImage}
            />
          </Pressable>
        )}
      />
    </View>
  );
}

/** The offer banners at the top of Home. */
export function HomePromo() {
  const navigation = useNavigation<HomeNavigation>();
  const focused = useIsFocused();
  const {width} = useWindowDimensions();
  const bannerQuery = useHomeBannersQuery(focused);
  const banners = bannerQuery.isError ? [] : bannerQuery.data ?? [];
  if (!banners.length) return null;

  return (
    <View style={styles.bannerRow}>
      <PromoCarousel
        key={banners.map(banner => banner.id).join(':')}
        banners={banners}
        active={focused}
        width={Math.max(280, width - spacing.md * 2)}
        onPress={() => navigation.navigate('CustomerHomeSearch')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bannerRow: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  promoCarousel: {
    width: '100%',
  },
  // No border or fill: the banner art carries the Home top's colours, so any edge shows as a thin line.
  bannerSlide: {
    aspectRatio: 2,
    overflow: 'hidden',
    borderRadius: radius.lg,
  },
  bannerImage: {
    width: '100%',
    height: '100%',
  },
});
