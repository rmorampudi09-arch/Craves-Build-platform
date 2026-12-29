import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  Pressable,
  RefreshControl,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import Svg, {Defs, LinearGradient, Rect, Stop} from 'react-native-svg';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useCustomerBottomNavScroll} from '../../../app/navigation/CustomerBottomNavController';
import type {CustomerHomeStackParamList} from '../../../app/navigation/types';
import {useAppDispatch, useAppSelector} from '../../../app/store/hooks';
import {toAppApiError} from '../../../core/http/apiError';
import {classifyResponsiveWidth, responsiveLayout} from '../../../design/responsive';
import {
  colors,
  elevation,
  fontWeight,
  homeTop,
  radius,
  spacing,
  touchTarget,
  typography,
  iconSize,
} from '../../../design/tokens';
import {Button} from '../../../shared/components/Button';
import {EmptyIllustration} from '../../../shared/components/EmptyIllustration';
import {Icon} from '../../../shared/components/Icon';
import {CLOUD_FILL_MS, CloudFill} from '../components/CloudFill';
import {CATEGORY_RAIL_PINNED_LIFT, HomeCategoryRail} from '../components/HomeCategoryRail';
import {HomeFoodTypeMenu} from '../components/HomeFoodTypeMenu';
import {HomeKitchenCard} from '../components/HomeKitchenCard';
import {HomePromo} from '../components/PromoCarousel';
import {
  OfflineNotice,
  RecoverableErrorBanner,
  TerminalState,
} from '../../../shared/components/LifecycleStates';
import {ScreenShell} from '../../../shared/components/ScreenShell';
import {CustomerEmptyState} from '../../customerEmptyStates/components/CustomerEmptyState';
import {customerEmptyStateAdapters} from '../../customerEmptyStates/customerEmptyStateAdapters';
import {CustomerHeader} from '../../customerShell/components/CustomerHeader';
import {
  CustomerLocationSelector,
  DeliveryAddressEditor,
  type DeliveryAddressEditorTarget,
} from '../../customerShell/components/CustomerLocationSelector';
import {
  browsingLocationLabel,
  useCustomerHeaderState,
} from '../../customerShell/hooks/useCustomerHeaderState';
import {
  useFavoriteKitchensQuery,
  useToggleFavoriteKitchen,
} from '../../favorites/query/homeFavoriteQueries';
import {
  applyDishLabelFilters,
  applyHomeDiscoveryFilters,
  labelsForHomeFilter,
  shouldLoadMoreForLabelFilter,
} from '../../discoveryFilters/discoveryFilterApplication';
import {useNearbyDishLabels} from '../../dishLabels/state/nearbyDishLabels';
import {
  discoveryFilterActions,
  getActiveDiscoveryFilterCount,
  resolveDiscoveryFilterSession,
  type DiscoveryDietOption,
} from '../../discoveryFilters/state/discoveryFilterSlice';
import {useDiscoverySearchSession} from '../../discoverySearch/hooks/useDiscoverySearchSession';
import {flattenNearbyDishPages} from '../homePresentation';
import {useHomeNearbyDishesQuery} from '../query/homeFeedQueries';
import {useDeletionStripVisible} from '../../accountDeletion/state/useDeletionStripVisible';
import {launchAlertErrorText, useLaunchAlert} from '../api/launchAlertApi';
import {HomeComingSoonPage} from '../components/HomeComingSoonPage';
import {
  buildHomeKitchenCards,
  flattenNearbyKitchenPages,
  type HomeKitchenCardModel,
} from '../../chefDiscovery/chefDiscoveryPresentation';
import {
  useKitchenListRefresh,
  useNearbyChefDiscoveryQuery,
} from '../../chefDiscovery/query/nearbyChefDiscoveryQueries';
import {useQueryClient} from '@tanstack/react-query';
import {homeBannerQueryKey} from '../query/homeBannerQueries';

const HOME_RADIUS_METERS = 5_000;
// Same sizes as the Kitchens tab, so both tabs share their cached requests.
const KITCHEN_PAGE_SIZE = 20;
const DISH_PAGE_SIZE = 100;
const LOCATION_WAIT_MS = 1500;
/** Search pill and filter button height on the Home board. */
const SEARCH_ROW_HEIGHT = 52;
const HEADER_COLLAPSE_START = 10;
const HEADER_COLLAPSE_END = 80;
const PIN_RELEASE_PX = 24;
const RAIL_SHRINK_MS = 300;
/** White search, food type and filter controls lift off the red band with a soft shadow. */
const WHITE_CARD_SHADOW = {
  shadowColor: colors.espressoBrown,
  shadowOpacity: 0.14,
  shadowRadius: 8,
  shadowOffset: {width: 0, height: 2},
  elevation: 3,
} as const;

type HomeFeedListItem =
  | {kind: 'categories'; key: 'categories'}
  | {kind: 'kitchens-header'; key: 'kitchens-header'}
  | {kind: 'empty'; key: 'empty'}
  | {kind: 'kitchen'; key: string; kitchen: HomeKitchenCardModel};

function HomeFeedSkeleton() {
  return (
    <View
      accessibilityLabel="Loading kitchens near you"
      accessibilityRole="progressbar"
      style={styles.skeletonWrap}>
      <View style={styles.skeletonHero} />
      <View style={styles.skeletonLineWide} />
      <View style={styles.skeletonLine} />
      <View style={styles.skeletonCard} />
      <View style={styles.skeletonCard} />
    </View>
  );
}

export function CustomerHomeScreen() {
  const queryClient = useQueryClient();
  const navigation = useNavigation<
    NativeStackNavigationProp<CustomerHomeStackParamList, 'CustomerHomeRoot'>
  >();
  const dispatch = useAppDispatch();
  const identity = useAppSelector(state => state.auth.identity);
  const selectedLocation = useAppSelector(state => state.customerShell.selectedLocation);
  const storedFilters = useAppSelector(state => state.discoveryFilters.sessions.HOME);
  const header = useCustomerHeaderState();
  const favoriteKitchens = useFavoriteKitchensQuery();
  const toggleFavoriteKitchen = useToggleFavoriteKitchen();
  useKitchenListRefresh();
  const bottomNavScroll = useCustomerBottomNavScroll();
  const insets = useSafeAreaInsets();
  const {width, height, fontScale} = useWindowDimensions();
  const compactLayout =
    classifyResponsiveWidth(width) === 'compact' ||
    fontScale >= responsiveLayout.enlargedFontScale;
  const listBottomPadding = Math.max(
    spacing.xxxl * 3,
    insets.bottom + touchTarget.comfortable + spacing.xxxl,
  );
  const [locationSelectorVisible, setLocationSelectorVisible] = useState(false);
  const [addressEditor, setAddressEditor] = useState<DeliveryAddressEditorTarget | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const listRef = useRef<FlatList<HomeFeedListItem>>(null);
  // The search row spans about 12-64 dp of the list; the header morphs while it scrolls under.
  const scrollY = useRef(new Animated.Value(0)).current;
  const headerCollapse = useMemo(
    () =>
      scrollY.interpolate({
        inputRange: [HEADER_COLLAPSE_START, HEADER_COLLAPSE_END],
        outputRange: [0, 1],
        extrapolate: 'clamp',
      }),
    [scrollY],
  );
  const [headerCollapsed, setHeaderCollapsed] = useState(false);
  // The category row pins once the list has scrolled past everything above it (the list header).
  const railOffsetRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const [railPinned, setRailPinned] = useState(false);
  // White clouds cover the red header while the row is pinned; then the header switches to its white look.
  const [headerWhite, setHeaderWhite] = useState(false);
  // 0 = red look, 1 = white look; runs with the clouds so text and icons fade instead of flipping.
  const headerWhiteness = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(headerWhiteness, {
      toValue: railPinned ? 1 : 0,
      duration: railPinned ? CLOUD_FILL_MS : CLOUD_FILL_MS / 1.6,
      easing: Easing.bezier(0.45, 0, 0.25, 1),
      useNativeDriver: true,
    }).start();
  }, [headerWhiteness, railPinned]);
  // 0 in the page, 1 pinned: the category row shrinks like Swiggy's, on the native driver so scrolling can't stutter it.
  const railPin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(railPin, {
      toValue: railPinned ? 1 : 0,
      duration: RAIL_SHRINK_MS,
      easing: Easing.bezier(0.4, 0, 0.2, 1),
      useNativeDriver: true,
    }).start();
  }, [railPin, railPinned]);
  const [railHeight, setRailHeight] = useState(0);
  const [headerSize, setHeaderSize] = useState({width: 0, height: 0});
  const [listViewportHeight, setListViewportHeight] = useState(0);
  const [railOffset, setRailOffset] = useState(0);
  const onFeedScroll = useMemo(
    () =>
      Animated.event([{nativeEvent: {contentOffset: {y: scrollY}}}], {
        useNativeDriver: true,
        listener: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
          bottomNavScroll.onScroll(event);
          const offset = event.nativeEvent.contentOffset.y;
          scrollOffsetRef.current = offset;
          const next = offset > (HEADER_COLLAPSE_START + HEADER_COLLAPSE_END) / 2;
          setHeaderCollapsed(current => (current === next ? current : next));
          // Unpins a little later than it pins, so resting right at the edge can't flicker the colours.
          setRailPinned(current => {
            const rail = railOffsetRef.current;
            return rail > 0 && offset >= rail - (current ? PIN_RELEASE_PX : 0.5);
          });
        },
      }),
    [bottomNavScroll, scrollY],
  );
  const pinnedCategoryScrollRef = useRef(false);
  // While the row is pinned, a new category starts its list at the first kitchen under the row.
  const selectCategory = useCallback((category: string | null) => {
    pinnedCategoryScrollRef.current =
      railOffsetRef.current > 0 && scrollOffsetRef.current >= railOffsetRef.current - 0.5;
    setSelectedCategory(category);
  }, []);
  useEffect(() => {
    if (!pinnedCategoryScrollRef.current) return;
    pinnedCategoryScrollRef.current = false;
    listRef.current?.scrollToOffset({offset: railOffsetRef.current, animated: false});
  }, [selectedCategory]);
  const scrollToTop = useCallback(() => {
    listRef.current?.scrollToOffset({offset: 0, animated: true});
  }, []);

  // Status bar icons follow the header (light on red, dark on white) while Home is in front;
  // the entry is popped on blur so other screens keep theirs.
  const statusEntryRef = useRef<ReturnType<typeof StatusBar.pushStackEntry> | null>(null);
  const homeFocusedRef = useRef(false);
  const headerWhiteRef = useRef(headerWhite);
  const applyStatusBar = useCallback((white: boolean) => {
    if (statusEntryRef.current) StatusBar.popStackEntry(statusEntryRef.current);
    statusEntryRef.current = StatusBar.pushStackEntry({barStyle: white ? 'dark-content' : 'light-content'});
  }, []);
  useFocusEffect(
    useCallback(() => {
      homeFocusedRef.current = true;
      applyStatusBar(headerWhiteRef.current);
      return () => {
        homeFocusedRef.current = false;
        if (statusEntryRef.current) StatusBar.popStackEntry(statusEntryRef.current);
        statusEntryRef.current = null;
      };
    }, [applyStatusBar]),
  );

  const searchScopeKey =
    identity?.id && selectedLocation
      ? `${identity.id}:${selectedLocation.addressId}`
      : null;
  const search = useDiscoverySearchSession('HOME', searchScopeKey);
  const appliedFilters = useMemo(
    () => resolveDiscoveryFilterSession(storedFilters, searchScopeKey).applied,
    [searchScopeKey, storedFilters],
  );
  const serverFoodType =
    appliedFilters.diets.length === 1 ? appliedFilters.diets[0] ?? null : null;
  const serverSort =
    appliedFilters.sort === 'PRICE_LOW_TO_HIGH'
      ? 'PRICE_ASC'
      : appliedFilters.sort === 'PRICE_HIGH_TO_LOW'
        ? 'PRICE_DESC'
        : appliedFilters.sort === 'PREPARATION_TIME_ASC'
          ? 'PREPARATION_TIME_ASC'
          : appliedFilters.sort === 'NAME_ASC'
            ? 'NAME_ASC'
            : 'DISTANCE_ASC';
  const serverFilters = {
    category: selectedCategory,
    foodType: serverFoodType,
    minPrice: appliedFilters.minPrice,
    maxPrice: appliedFilters.maxPrice,
    maxPreparationTimeMinutes: appliedFilters.maxPreparationTimeMinutes,
    spiceLevel: appliedFilters.spiceLevel,
  };
  // The kitchens that cook what the filters ask for.
  const feed = useNearbyChefDiscoveryQuery({
    radiusMeters: HOME_RADIUS_METERS,
    size: KITCHEN_PAGE_SIZE,
    ...serverFilters,
    sort: serverSort === 'NAME_ASC' ? 'NAME_ASC' : 'DISTANCE_ASC',
  });
  // Every kitchen here, shared with the Kitchens tab. None at all = the coming-soon page.
  const kitchenDiscovery = useNearbyChefDiscoveryQuery({
    radiusMeters: HOME_RADIUS_METERS,
    size: KITCHEN_PAGE_SIZE,
  });
  // Home shows no dishes; they give each kitchen card its time, price and missing photo, and answer what the kitchen
  // list cannot: price and time sorts, two food types at once, and dish labels.
  // shortcut: that covers the loaded kitchens and the first 100 dishes; have the server do it once an area has more.
  const dishFeed = useHomeNearbyDishesQuery({
    radiusMeters: HOME_RADIUS_METERS,
    size: DISH_PAGE_SIZE,
    filters: {...serverFilters, query: null, sort: serverSort},
  });
  const restorePendingRef = useRef(search.scrollOffset > 0);

  const dishes = useMemo(
    () => flattenNearbyDishPages(dishFeed.data?.pages),
    [dishFeed.data?.pages],
  );
  const dishLabels = useNearbyDishLabels(dishes.map(dish => dish.id));
  const labelsForFilter = labelsForHomeFilter(dishLabels);
  const matchingDishes = useMemo(
    () =>
      applyDishLabelFilters(
        applyHomeDiscoveryFilters(dishes, appliedFilters),
        appliedFilters,
        labelsForFilter,
      ),
    [appliedFilters, dishes, labelsForFilter],
  );
  const labelFilterActive =
    appliedFilters.cuisineIds.length > 0 || appliedFilters.dietTags.length > 0;
  const onlyWithDishes = labelFilterActive || appliedFilters.diets.length > 1;
  const kitchens = useMemo(
    () =>
      buildHomeKitchenCards(flattenNearbyKitchenPages(feed.data?.pages), matchingDishes, {
        orderByDishes: ['PRICE_ASC', 'PRICE_DESC', 'PREPARATION_TIME_ASC'].includes(serverSort),
        onlyWithDishes,
      }),
    [feed.data?.pages, matchingDishes, onlyWithDishes, serverSort],
  );
  // A failed page load must not retry in a loop, so an error stops the extra loading.
  const loadMoreForLabels =
    !dishFeed.isFetchNextPageError &&
    shouldLoadMoreForLabelFilter({
      labelSelectionActive: labelFilterActive,
      labelsPending: dishLabels.pending,
      hasNextPage: dishFeed.hasNextPage,
      isFetchingNextPage: dishFeed.isFetchingNextPage,
      matchingCount: matchingDishes.length,
      loadedPages: dishFeed.data?.pages.length ?? 0,
    });
  const fetchNextDishPage = dishFeed.fetchNextPage;
  useEffect(() => {
    if (loadMoreForLabels) void fetchNextDishPage();
  }, [loadMoreForLabels, fetchNextDishPage]);
  // Failed dishes only leave prices out, unless the filters need them.
  const loadError = feed.error ?? (onlyWithDishes ? dishFeed.error : null);
  const matchingPending =
    onlyWithDishes &&
    (dishFeed.isPending ||
      loadMoreForLabels ||
      (labelFilterActive && (dishFeed.isFetchingNextPage || dishLabels.pending)));
  // With no kitchen at all there is nothing to browse: only the error and its Try again are useful.
  const nothingLoaded = Boolean(loadError) && kitchens.length === 0;
  const listData = useMemo<HomeFeedListItem[]>(() => {
    if (feed.locationRequired || nothingLoaded) {
      return [{kind: 'empty', key: 'empty'}];
    }

    return [
      {kind: 'categories', key: 'categories'},
      {kind: 'kitchens-header', key: 'kitchens-header'},
      ...(kitchens.length === 0
        ? [{kind: 'empty' as const, key: 'empty' as const}]
        : kitchens.map(kitchen => ({
            kind: 'kitchen' as const,
            key: `kitchen:${kitchen.kitchenId}`,
            kitchen,
          }))),
    ];
  }, [feed.locationRequired, kitchens, nothingLoaded]);
  const activeDiscoveryFilterCount = getActiveDiscoveryFilterCount(appliedFilters);
  const favoriteKitchenIds = useMemo(
    () => new Set(favoriteKitchens.items.map(item => item.kitchenId)),
    [favoriteKitchens.items],
  );

  useEffect(() => {
    restorePendingRef.current = search.scrollOffset > 0;
    if (search.scrollOffset === 0) {
      listRef.current?.scrollToOffset({offset: 0, animated: false});
    }
  }, [search.scrollOffset, searchScopeKey]);

  const queryError = loadError ? toAppApiError(loadError) : null;
  const offline = queryError?.code === 'NETWORK_ERROR';
  // The last address is read back just after Home opens: ask for one only when none has arrived by then.
  const [locationWaitOver, setLocationWaitOver] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLocationWaitOver(true), LOCATION_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const initialLoading = (feed.isPending || matchingPending) && !feed.locationRequired;
  const hasFilters = selectedCategory !== null || activeDiscoveryFilterCount > 0;
  const allOffline = !hasFilters && kitchens.length > 0 && kitchens.every(kitchen => !kitchen.live);
  const noKitchensHere =
    Boolean(selectedLocation) &&
    kitchenDiscovery.isSuccess &&
    (kitchenDiscovery.data.pages[0]?.kitchens.length ?? 0) === 0;
  const launchAlert = useLaunchAlert(selectedLocation, noKitchensHere);

  // The coming-soon page is white, so it takes the dark status bar icons like the white header.
  // The delete-request strip is pale amber, so it takes them too.
  const stripVisible = useDeletionStripVisible();
  const darkStatusBar = headerWhite || noKitchensHere || stripVisible;
  headerWhiteRef.current = darkStatusBar;
  useEffect(() => {
    if (homeFocusedRef.current) applyStatusBar(darkStatusBar);
  }, [applyStatusBar, darkStatusBar]);

  const retryFeed = () => {
    dishFeed.refetch();
    // Without filters both kitchen lists are the same request.
    if (hasFilters) kitchenDiscovery.refetch();
    void queryClient.invalidateQueries({queryKey: homeBannerQueryKey});
    return feed.refetch();
  };
  // Only a pull shows the spinner; the quiet refresh on coming back does not.
  const pullToRefresh = () => {
    setPullRefreshing(true);
    retryFeed().finally(() => setPullRefreshing(false));
  };

  const loadNextPage = useCallback(() => {
    if (feed.hasNextPage && !feed.isFetchingNextPage) {
      feed.fetchNextPage();
    }
  }, [feed]);

  const resetListPosition = useCallback(() => {
    restorePendingRef.current = false;
    listRef.current?.scrollToOffset({offset: 0, animated: false});
    search.clear();
  }, [search]);

  const openSearch = useCallback(() => {
    resetListPosition();
    navigation.navigate('CustomerHomeSearch');
  }, [navigation, resetListPosition]);

  const saveListOffset = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      search.saveScrollOffset(event.nativeEvent.contentOffset.y);
    },
    [search],
  );

  const restoreListOffset = useCallback(() => {
    if (
      restorePendingRef.current &&
      search.scrollOffset > 0 &&
      kitchens.length > 0
    ) {
      restorePendingRef.current = false;
      requestAnimationFrame(() => {
        listRef.current?.scrollToOffset({
          offset: search.scrollOffset,
          animated: false,
        });
      });
    }
  }, [kitchens.length, search.scrollOffset]);

  const handleFavorite = (kitchenId: string) => {
    if (!favoriteKitchens.identityId || toggleFavoriteKitchen.isPending) return;
    toggleFavoriteKitchen.mutate({kitchenId, favorite: favoriteKitchenIds.has(kitchenId)});
  };

  const openKitchen = useCallback(
    (kitchenId: string) => {
      navigation.navigate('CustomerKitchenProfile', {kitchenId});
    },
    [navigation],
  );

  const openMealPlans = useCallback(() => {
    navigation.navigate('CustomerSettingsSubscription');
  }, [navigation]);

  const openFilters = () => {
    navigation.navigate('CustomerFilterSort', {origin: 'HOME'});
  };

  const setDiets = (diets: DiscoveryDietOption[]) => {
    dispatch(
      discoveryFilterActions.filtersApplied({
        surface: 'HOME',
        scopeKey: searchScopeKey,
        filters: {...appliedFilters, diets},
      }),
    );
  };

  const clearFilters = () => {
    resetListPosition();
    setSelectedCategory(null);
    dispatch(
      discoveryFilterActions.filtersCleared({
        surface: 'HOME',
        scopeKey: searchScopeKey,
      }),
    );
  };

  const emptyState = (() => {
    if (feed.locationRequired) {
      if (!locationWaitOver) {
        return <HomeFeedSkeleton />;
      }
      return (
        <View style={styles.noLocationCard}>
          <EmptyIllustration name="location" />
          <Text accessibilityRole="header" style={styles.noLocationTitle}>
            Where should Craves deliver?
          </Text>
          <Text style={styles.noLocationBody}>
            Home chefs, dishes and delivery times depend on your address.
          </Text>
          <View style={styles.noLocationActions}>
            <Button
              label="Use current location"
              leftIcon="gps"
              onPress={() => setAddressEditor({mode: 'add', start: 'current-location'})}
            />
            <Button
              label="Search area or street"
              leftIcon="search"
              onPress={() => setAddressEditor({mode: 'add', start: 'search'})}
              variant="outline"
            />
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setLocationSelectorVisible(true)}
            style={({pressed}) => [styles.noLocationLink, pressed && styles.noLocationPressed]}>
            <Text style={styles.noLocationLinkText}>Choose a saved address</Text>
          </Pressable>
        </View>
      );
    }
    if (initialLoading) {
      return <HomeFeedSkeleton />;
    }
    if (queryError && nothingLoaded) {
      if (offline) {
        return (
          <CustomerEmptyState
            actionPending={feed.isFetching}
            connectivity="OFFLINE"
            model={customerEmptyStateAdapters.noInternet()}
            onAction={actionId => {
              if (actionId === 'RETRY') {
                retryFeed();
              }
            }}
            testID="customer-home-offline"
          />
        );
      }
      return (
        <TerminalState
          illustration="loadError"
          title="Kitchens could not be loaded"
          description={queryError.message}
          actionLabel="Try again"
          onAction={retryFeed}
        />
      );
    }
    return (
      <TerminalState
        illustration="search"
        title="No matching kitchens"
        description="Try a different category or filter."
        actionLabel="Clear filters"
        onAction={clearFilters}
      />
    );
  })();

  // The red band fades to white by the bottom of the banner (search row + banner top gap + 2:1 banner).
  const topFadeHeight = SEARCH_ROW_HEIGHT + spacing.sm + spacing.md + Math.max(280, width - spacing.md * 2) / 2;
  const headerContent = (
    <View
      onLayout={event => {
        const headerHeight = event.nativeEvent.layout.height;
        railOffsetRef.current = headerHeight;
        setRailOffset(headerHeight);
      }}>
      {selectedLocation ? (
        <>
          <Svg
            pointerEvents="none"
            width="100%"
            height={topFadeHeight}
            style={[styles.topFade, {height: topFadeHeight}]}>
            <Defs>
              <LinearGradient id="homeTopFade" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={homeTop.background} />
                <Stop offset="0.45" stopColor={homeTop.fadeMiddle} />
                <Stop offset="1" stopColor={colors.white} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height={topFadeHeight} fill="url(#homeTopFade)" />
          </Svg>
          <View style={[styles.searchRow, compactLayout && styles.searchRowCompact]}>
            {/* Home only opens the search page, so the field is a button. */}
            <Pressable
              accessibilityHint="Opens search"
              accessibilityLabel="Search nearby meals"
              accessibilityRole="search"
              onPress={openSearch}
              style={({pressed}) => [styles.searchField, pressed && styles.searchFieldPressed]}>
              <Icon name="search" size={iconSize.md} color={colors.flameRed} surface={false} />
              <Text numberOfLines={1} style={styles.searchPlaceholder}>
                Search dishes or kitchens
              </Text>
            </Pressable>
            {/* Fades as its round twin rises into the header. */}
            <Animated.View
              style={{
                opacity: headerCollapse.interpolate({
                  inputRange: [0, 0.45],
                  outputRange: [1, 0],
                  extrapolate: 'clamp',
                }),
              }}>
              <HomeFoodTypeMenu
                diets={appliedFilters.diets}
                onChange={setDiets}
                style={styles.foodTypeMenuPill}
              />
            </Animated.View>
            <Pressable
              accessibilityHint="Open filter and sort options"
              accessibilityLabel="Filters"
              accessibilityRole="button"
              onPress={openFilters}
              style={({pressed}) => [
                styles.filterButton,
                // The food type pill shows diets itself, so only other filters light this up.
                activeDiscoveryFilterCount - appliedFilters.diets.length > 0 &&
                  styles.filterButtonActive,
                pressed && styles.filterButtonPressed,
              ]}>
              <Icon
                name="filter"
                size={iconSize.md}
                color={colors.flameRed}
                surface={false}
              />
            </Pressable>
          </View>

          <HomePromo />

          {nothingLoaded ? null : (
            <View style={styles.mindHeadingRow}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>
                What's on your mind
              </Text>
            </View>
          )}
        </>
      ) : null}
    </View>
  );

  const locationModals = (
    <>
      <CustomerLocationSelector
        visible={locationSelectorVisible}
        onClose={() => setLocationSelectorVisible(false)}
      />
      {addressEditor ? (
        <DeliveryAddressEditor
          onClose={() => setAddressEditor(null)}
          target={addressEditor}
        />
      ) : null}
    </>
  );

  if (noKitchensHere && selectedLocation) {
    return (
      <ScreenShell edges={[]} keyboardAvoiding={false} testID="customer-home">
        <HomeComingSoonPage
          bottomPadding={listBottomPadding}
          locationLabel={browsingLocationLabel(selectedLocation.label)}
          locationName={selectedLocation.displayName}
          notifyError={launchAlert.error ? launchAlertErrorText(launchAlert.error) : null}
          notifyPending={launchAlert.saving}
          onChangeAddress={() => setLocationSelectorVisible(true)}
          onNotify={launchAlert.subscribe}
          onRefresh={retryFeed}
          refreshing={kitchenDiscovery.isRefetching}
          subscribed={launchAlert.subscribed}
          topInset={insets.top}
        />
        {locationModals}
      </ScreenShell>
    );
  }

  const renderHeader = (tone: 'red' | 'light') => (
    <CustomerHeader
      tone={tone}
      transparent
      onPressLocation={() => setLocationSelectorVisible(true)}
      onPressNotifications={header.openNotifications}
      onPressMealPlans={openMealPlans}
      collapse={selectedLocation ? headerCollapse : undefined}
      collapsed={headerCollapsed}
      collapsedAccessory={
        <HomeFoodTypeMenu
          diets={appliedFilters.diets}
          onChange={setDiets}
          testID={tone === 'light' ? 'home-food-type-header' : 'home-food-type-header-red'}
        />
      }
    />
  );

  return (
    <ScreenShell edges={[]} keyboardAvoiding={false} testID="customer-home">
      {/* The header pads itself under the status bar, so the clouds can cover the status bar too. */}
      <View
        onLayout={event => {
          const {width: headerWidth, height: headerHeight} = event.nativeEvent.layout;
          setHeaderSize(current =>
            current.width === headerWidth && current.height === headerHeight
              ? current
              : {width: headerWidth, height: headerHeight},
          );
        }}
        style={[styles.fixedHeader, {paddingTop: insets.top}]}>
        <CloudFill
          active={railPinned}
          color={colors.white}
          edge="bottom"
          height={headerSize.height}
          onCoveredChange={setHeaderWhite}
          testID="home-header-cloud"
          width={headerSize.width}
        />
        {/* Both looks stay mounted and crossfade with the clouds, so no colour jumps in one frame. */}
        <Animated.View
          pointerEvents={headerWhite ? 'none' : 'box-none'}
          accessibilityElementsHidden={headerWhite}
          importantForAccessibility={headerWhite ? 'no-hide-descendants' : 'auto'}
          style={{opacity: headerWhiteness.interpolate({inputRange: [0, 1], outputRange: [1, 0]})}}>
          {renderHeader('red')}
        </Animated.View>
        <Animated.View
          pointerEvents={headerWhite ? 'box-none' : 'none'}
          accessibilityElementsHidden={!headerWhite}
          importantForAccessibility={headerWhite ? 'auto' : 'no-hide-descendants'}
          style={[styles.whiteHeader, {top: insets.top, opacity: headerWhiteness}]}>
          {renderHeader('light')}
        </Animated.View>
      </View>
      <View style={styles.feedContainer}>
        <Animated.FlatList
          ref={listRef}
          data={listData}
          keyExtractor={item => item.key}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          removeClippedSubviews={false}
          style={styles.feedList}
          onLayout={event => setListViewportHeight(event.nativeEvent.layout.height)}
          ListFooterComponent={
            feed.isFetchingNextPage ? (
              <ActivityIndicator
                accessibilityLabel="Loading more kitchens"
                color={colors.flameRed}
                style={styles.footerLoader}
              />
            ) : !feed.hasNextPage && kitchens.length > 0 ? (
              <Pressable
                accessibilityHint="Scrolls back to the top of Home"
                accessibilityLabel="Back to top"
                accessibilityRole="button"
                onPress={scrollToTop}
                style={({pressed}) => [styles.backToTop, pressed && styles.backToTopPressed]}
                testID="home-back-to-top">
                <MaterialDesignIcons color={colors.flameRedAccessible} name="arrow-up" size={iconSize.sm} />
                <Text style={styles.backToTopText}>Back to top</Text>
              </Pressable>
            ) : null
          }
          ListHeaderComponent={headerContent}
          onContentSizeChange={restoreListOffset}
          onEndReached={loadNextPage}
          onEndReachedThreshold={0.6}
          onMomentumScrollEnd={saveListOffset}
          onScroll={onFeedScroll}
          stickyHeaderIndices={feed.locationRequired || nothingLoaded ? undefined : [1]}
          onScrollEndDrag={saveListOffset}
          refreshControl={
            <RefreshControl
              colors={[colors.flameRed]}
              onRefresh={pullToRefresh}
              refreshing={pullRefreshing}
              tintColor={colors.flameRed}
            />
          }
          renderItem={({item}) => {
            if (item.kind === 'categories') {
              return (
                <View onLayout={event => setRailHeight(event.nativeEvent.layout.height)}>
                  {/* The white behind the row shrinks from its top with the photos, so the kitchens show through the freed strip. */}
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.stickyCategoryBackdrop,
                      railHeight > 0 && {
                        transform: [
                          {translateY: railPin.interpolate({inputRange: [0, 1], outputRange: [0, -CATEGORY_RAIL_PINNED_LIFT / 2]})},
                          {scaleY: railPin.interpolate({inputRange: [0, 1], outputRange: [1, 1 - CATEGORY_RAIL_PINNED_LIFT / railHeight]})},
                        ],
                      },
                    ]}
                  />
                  <HomeCategoryRail
                    selectedCategory={selectedCategory}
                    onSelect={selectCategory}
                    pinProgress={railPin}
                    pinned={railPinned}
                  />
                </View>
              );
            }

            if (item.kind === 'kitchens-header') {
              return (
                <View>
                  <View style={styles.sectionHeadingRow}>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>Kitchens near you</Text>
                    {allOffline ? (
                      <Text style={styles.sectionCaption}>
                        No kitchen is available right now. You can still open one to see its menu.
                      </Text>
                    ) : null}
                  </View>
                  {queryError && kitchens.length > 0 ? (
                    offline ? (
                      <OfflineNotice
                        message={queryError.message}
                        onRetry={retryFeed}
                        style={styles.inlineNotice}
                      />
                    ) : (
                      <RecoverableErrorBanner
                        message={queryError.message}
                        onRetry={retryFeed}
                        style={styles.inlineNotice}
                      />
                    )
                  ) : null}
                </View>
              );
            }

            if (item.kind === 'empty') {
              return (
                <View style={[styles.emptyResultSpace, {minHeight: height}, nothingLoaded && styles.nothingLoadedSpace]}>
                  {/* Not stretched over the tall space, so the message sits near the top instead of below the screen. */}
                  <View>{emptyState}</View>
                </View>
              );
            }

            return (
              <HomeKitchenCard
                kitchen={item.kitchen}
                favorite={favoriteKitchenIds.has(item.kitchen.kitchenId)}
                favoritePending={toggleFavoriteKitchen.isPending}
                onFavorite={handleFavorite}
                onPress={openKitchen}
              />
            );
          }}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.listContent,
            {paddingBottom: listBottomPadding},
            // Always room to keep the category row pinned, even for a category with one kitchen or none.
            railOffset > 0 && listViewportHeight > 0 && {minHeight: railOffset + listViewportHeight},
          ]}
        />
      </View>
      {locationModals}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  noLocationCard: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.md,
    marginTop: spacing.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xxl,
    paddingBottom: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
    ...elevation.card,
  },
  noLocationTitle: {
    color: colors.textPrimary,
    fontSize: typography.hero - 2,
    fontWeight: fontWeight.bold,
    textAlign: 'center',
  },
  noLocationBody: {
    color: colors.textSecondary,
    fontSize: typography.body,
    textAlign: 'center',
  },
  noLocationActions: {alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.xs},
  noLocationLink: {minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm},
  noLocationPressed: {opacity: 0.84},
  noLocationLinkText: {
    color: colors.flameRedAccessible,
    fontSize: typography.small + 1,
    fontWeight: fontWeight.semibold,
  },
  fixedHeader: {
    backgroundColor: homeTop.background,
    // Lets the food type circle rise over the list edge into the header.
    zIndex: 2,
  },
  whiteHeader: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  feedContainer: {
    flex: 1,
    backgroundColor: colors.white,
  },
  topFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  feedList: {
    flex: 1,
  },
  listContent: {
    flexGrow: 1,
    backgroundColor: colors.surfaceBase,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  searchRowCompact: {
    gap: spacing.xs,
  },
  searchField: {
    minWidth: 0,
    flex: 1,
    height: SEARCH_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.white,
    backgroundColor: colors.white,
    ...WHITE_CARD_SHADOW,
  },
  searchFieldPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  searchPlaceholder: {
    minWidth: 0,
    flex: 1,
    color: colors.placeholder,
    fontSize: typography.body,
  },
  filterButton: {
    width: SEARCH_ROW_HEIGHT,
    height: SEARCH_ROW_HEIGHT,
    flexShrink: 0,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.white,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    ...WHITE_CARD_SHADOW,
  },
  filterButtonActive: {
    borderColor: colors.flameRed,
  },
  foodTypeMenuPill: {
    width: SEARCH_ROW_HEIGHT,
    height: SEARCH_ROW_HEIGHT,
  },
  filterButtonPressed: {
    opacity: 0.78,
    transform: [{scale: 0.96}],
  },
  mindHeadingRow: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxs,
  },
  stickyCategoryBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.surfaceBase,
  },
  // The red top fades out behind the message instead of ending in a line.
  nothingLoadedSpace: {paddingTop: spacing.xxl, backgroundColor: 'transparent'},
  emptyResultSpace: {
    backgroundColor: colors.surfaceBase,
  },
  sectionHeadingRow: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
  },
  sectionTitle: {
    color: colors.espressoBrown,
    fontSize: typography.heading,
    fontWeight: fontWeight.bold,
  },
  sectionCaption: {
    color: colors.textSecondary,
    fontSize: typography.small,
    marginTop: spacing.xxs,
  },
  inlineNotice: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  footerLoader: {
    paddingVertical: spacing.lg,
  },
  backToTop: {
    alignSelf: 'center',
    minHeight: touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  backToTopPressed: {backgroundColor: colors.surfaceMuted},
  backToTopText: {
    color: colors.textPrimary,
    fontSize: typography.small,
    fontWeight: fontWeight.semibold,
  },
  skeletonWrap: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  skeletonHero: {
    height: 88,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonLineWide: {
    width: '72%',
    height: 20,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonLine: {
    width: '44%',
    height: 14,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonCard: {
    aspectRatio: 1.25,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
});
