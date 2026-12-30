import React, {useEffect, useMemo, useRef, useState} from 'react';
import {askKitchenSwitch} from '../../cart/components/KitchenSwitchDialog';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {
  StackActions,
  useNavigation,
  useRoute,
  type NavigationProp,
  type RouteProp,
} from '@react-navigation/native';
import {BlurTargetView} from 'expo-blur';
import type {CustomerDishDetailStackParamList} from '../../../app/navigation/types';
import {useAppDispatch, useAppSelector} from '../../../app/store/hooks';
import {toAppApiError} from '../../../core/http/apiError';
import {shouldStackCriticalActions} from '../../../design/responsive';
import {
  borderWidth,
  colors,
  elevation,
  fontWeight,
  photoGlassShadow,
  radius,
  spacing,
  touchTarget,
  typography,
  iconSize,
} from '../../../design/tokens';
import {Button} from '../../../shared/components/Button';
import {
  OfflineNotice,
  RecoverableErrorBanner,
  TerminalState,
} from '../../../shared/components/LifecycleStates';
import {LiquidGlassSurface} from '../../../shared/components/LiquidGlassSurface';
import {ScreenShell} from '../../../shared/components/ScreenShell';
import type {CartLine} from '../../cart/domain/cartTypes';
import {
  addCartItem,
  removeCartItem,
  setCartItemQuantity,
  switchCartKitchen,
  type CartMutationOutcome,
} from '../../cart/state/cartMutations';
import {getKitchenInitials} from '../../chefDiscovery/chefDiscoveryPresentation';
import {FoodTypePill} from '../../customerSubscription/components/MealPlanUi';
import {
  isFavoriteMenuItem,
  useCustomerFavoritesQuery,
  useToggleCustomerFavorite,
} from '../../favorites/query/customerFavoritesQueries';
import type {CustomerDishDetailImage} from '../api/dishDetailApi';
import {
  evaluateDishCartRevalidation,
  formatDishDetailPrice,
} from '../dishDetailPurchase';
import {CustomerChefFace} from '../../customerShell/components/CustomerChefFace';
import {useCustomerKitchenProfileQuery} from '../../kitchenProfile/query/kitchenProfileQueries';
import {kitchenNavigationAction} from '../dishDetailNavigation';
import {DishFoodFactsCard} from '../../foodFacts/components/DishFoodFactsCard';
import {AddToListSheet, useFoodListsOn} from '../../foodLists/FoodListsUi';
import {ReportLink} from '../../trustReports/ReportLink';
import {useCustomerDishDetailQuery} from '../query/dishDetailQueries';
import {menuCategoryLabel} from '../../../shared/catalog/menuCategories';
import {DISH_UNAVAILABLE_CODE} from '../api/dishDetailApi';
import {useDishBatch} from '../../dishBatches/dishBatches';
import {ChoiceGroups, ChoiceMark, MealHoursNote} from '../../menuOptions/components/ChoiceGroups';
import {MEAL_NAMES, rememberText} from '../../menuOptions/domain/menuOptions';
import {dishPicks} from '../../menuOptions/state/dishPicks';
import {useDishChoices} from '../../menuOptions/state/useDishChoices';
import {usePageWidth} from '../../../shared/components/WideLayout';

type DishDetailRoute = RouteProp<
  CustomerDishDetailStackParamList,
  'CustomerDishDetail'
>;

type DishDetailNavigation = NavigationProp<
  CustomerDishDetailStackParamList,
  'CustomerDishDetail'
>;

const HERO_HEIGHT = 250;

interface DishFact {
  icon: React.ComponentProps<typeof MaterialDesignIcons>['name'];
  value: string;
  label: string;
}

function DetailSkeleton() {
  return (
    <View
      accessibilityLabel="Loading dish details"
      accessibilityRole="progressbar"
      style={styles.skeletonWrap}>
      <View style={styles.skeletonMedia} />
      <View style={styles.skeletonTitle} />
      <View style={styles.skeletonLine} />
      <View style={styles.skeletonCard} />
      <View style={styles.skeletonCard} />
    </View>
  );
}

function spiceLabel(spiceLevel: 'MILD' | 'MEDIUM' | 'SPICY' | null): string | null {
  if (!spiceLevel) return null;
  return spiceLevel.charAt(0) + spiceLevel.slice(1).toLowerCase();
}

export function CustomerDishDetailScreen() {
  const navigation = useNavigation<DishDetailNavigation>();
  const route = useRoute<DishDetailRoute>();
  const dispatch = useAppDispatch();
  const {fontScale} = useWindowDimensions();
  const width = usePageWidth();
  const detail = useCustomerDishDetailQuery(route.params.menuItemId);
  const favorites = useCustomerFavoritesQuery();
  const toggleFavorite = useToggleCustomerFavorite();
  const cartSnapshot = useAppSelector(state => state.cart.snapshot);
  const cartMutations = useAppSelector(state => state.cart.mutations);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [sharing, setSharing] = useState(false);
  const listsOn = useFoodListsOn();
  const [addingToList, setAddingToList] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const [purchaseMessage, setPurchaseMessage] = useState<string | null>(null);
  const [interactionNotice, setInteractionNotice] = useState<string | null>(null);
  const galleryRef = useRef<FlatList<CustomerDishDetailImage>>(null);
  const heroTarget = useRef<View | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const galleryWidth = Math.max(1, width);
  const stackPurchaseActions = shouldStackCriticalActions(width, fontScale);

  const dish = detail.data;
  const kitchenProfile = useCustomerKitchenProfileQuery(dish?.kitchen.id ?? '');
  const favorite = isFavoriteMenuItem(favorites.data, route.params.menuItemId);
  const cartLine = useMemo<CartLine | null>(
    () =>
      cartSnapshot?.lines.find(line => line.menuItemId === route.params.menuItemId) ??
      null,
    [cartSnapshot?.lines, route.params.menuItemId],
  );
  const basePaise = Math.round((dish?.price.amount ?? 0) * 100);
  const choices = useDishChoices({
    menuItemId: route.params.menuItemId,
    kitchenId: dish?.kitchen.id ?? null,
    basePaise,
    inCart: cartLine !== null,
  });
  const batch = useDishBatch(route.params.menuItemId);
  // How many the first Add puts in the cart; a dish with choices picks this in the bottom bar.
  const [firstQuantity, setFirstQuantity] = useState(1);
  const shownQuantity = cartLine?.quantity ?? firstQuantity;
  const sellable = choices.served && (batch?.canOrder ?? true);
  const canAddMore = sellable && (!batch || shownQuantity < batch.remaining);
  const queryError = detail.error ? toAppApiError(detail.error) : null;
  const offline = queryError?.code === 'NETWORK_ERROR';
  const addPending =
    cartMutations[`menu:${route.params.menuItemId}`]?.status === 'PENDING';
  const quantityPending = cartLine
    ? cartMutations[`line:${cartLine.lineId}`]?.status === 'PENDING'
    : false;
  const purchaseBusy = revalidating || addPending || quantityPending;
  const favoriteBusy = favorites.sessionRequired || toggleFavorite.isPending;

  useEffect(() => {
    setGalleryIndex(0);
    setPurchaseMessage(null);
    setInteractionNotice(null);
    setFirstQuantity(1);
    galleryRef.current?.scrollToOffset({offset: 0, animated: false});
    scrollRef.current?.scrollTo({y: 0, animated: false});
  }, [route.params.menuItemId]);

  useEffect(() => {
    const nextImageUrl = dish?.images[galleryIndex + 1]?.url;
    if (nextImageUrl) Image.prefetch(nextImageUrl).catch(() => undefined);
  }, [dish?.images, galleryIndex]);

  const handleGalleryScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / galleryWidth);
    if (dish?.images.length) {
      setGalleryIndex(Math.max(0, Math.min(nextIndex, dish.images.length - 1)));
    }
  };

  const handleFavorite = () => {
    if (favoriteBusy) return;
    setInteractionNotice(null);
    toggleFavorite.mutate(
      {menuItemId: route.params.menuItemId, favorite},
      {
        onError: () =>
          setInteractionNotice('Favorite could not be updated. Please try again.'),
      },
    );
  };

  const handleShare = async () => {
    if (!dish || sharing) return;
    setInteractionNotice(null);
    setSharing(true);
    try {
      await Share.share({
        message: `${dish.itemName} from ${
          dish.kitchen.displayName ?? dish.kitchen.kitchenName
        } on Craves`,
      });
    } catch (error) {
      setInteractionNotice(toAppApiError(error).message);
    } finally {
      setSharing(false);
    }
  };

  const handleCartOutcome = (
    outcome: CartMutationOutcome,
    refreshedPrice: number,
    closeWhenAdded = false,
  ) => {
    if (outcome.status === 'FAILED') {
      setPurchaseMessage(outcome.error.message);
      return;
    }
    if (outcome.status !== 'APPLIED') return;
    if (closeWhenAdded) choices.save();

    const line = outcome.snapshot.lines.find(
      item => item.menuItemId === route.params.menuItemId,
    );
    if (line && Number(line.unitPrice.amount) !== refreshedPrice) {
      setPurchaseMessage(
        'Your cart was updated with the latest price returned by Craves.',
      );
      return;
    }
    setPurchaseMessage(null);
    // A first Add closes the popup; − / + on a dish already in the cart keeps it open.
    if (closeWhenAdded) navigation.goBack();
  };

  const revalidateAndIncrease = async () => {
    if (!dish || purchaseBusy) return;

    setPurchaseMessage(null);
    setRevalidating(true);
    try {
      const refreshed = await detail.refetch();
      if (refreshed.isError || !refreshed.data) {
        setPurchaseMessage(toAppApiError(refreshed.error).message);
        return;
      }

      const latestDish = refreshed.data;
      const decision = evaluateDishCartRevalidation(dish, latestDish);
      if (decision.status !== 'READY') {
        setPurchaseMessage(decision.message);
        return;
      }

      const otherKitchen =
        cartLine == null
          ? cartSnapshot?.lines.find(
              line => line.kitchenId !== latestDish.kitchen.id,
            ) ?? null
          : null;
      if (otherKitchen && cartSnapshot) {
        const expectedSnapshot = cartSnapshot;
        askKitchenSwitch({
          cartLines: expectedSnapshot.lines,
          newDish: {
            name: latestDish.itemName,
            kitchenName: latestDish.kitchen.displayName ?? latestDish.kitchen.kitchenName,
            priceLabel: formatDishDetailPrice(latestDish.price.amount, latestDish.price.currency),
            imageUrl: (latestDish.images.find(image => image.primary) ?? latestDish.images[0])?.url,
          },
          onReplace: () => {
            dispatch(
              switchCartKitchen({
                expectedSnapshot,
                menuItemId: latestDish.id,
                quantity: firstQuantity,
                expectedKitchenId: latestDish.kitchen.id,
              }),
            )
              .then(outcome =>
                handleCartOutcome(outcome, latestDish.price.amount, true),
              )
              .catch(() =>
                setPurchaseMessage(
                  'We couldn’t confirm the cart change. Check your cart before trying again.',
                ),
              );
          },
        });
        return;
      }

      const outcome = cartLine
        ? await dispatch(
            setCartItemQuantity({
              lineId: cartLine.lineId,
              quantity: cartLine.quantity + 1,
            }),
          )
        : await dispatch(
            addCartItem({menuItemId: latestDish.id, quantity: firstQuantity}),
          );
      handleCartOutcome(outcome, latestDish.price.amount, cartLine == null);
    } finally {
      setRevalidating(false);
    }
  };

  const decreaseQuantity = async () => {
    if (!cartLine || purchaseBusy) return;
    setPurchaseMessage(null);
    const outcome =
      cartLine.quantity <= 1
        ? await dispatch(removeCartItem({lineId: cartLine.lineId}))
        : await dispatch(
            setCartItemQuantity({
              lineId: cartLine.lineId,
              quantity: cartLine.quantity - 1,
            }),
          );
    if (outcome.status === 'FAILED') {
      setPurchaseMessage(outcome.error.message);
    } else if (outcome.status === 'APPLIED' && cartLine.quantity <= 1) {
      dishPicks.forget([cartLine.menuItemId]).catch(() => undefined);
    }
  };

  if (detail.invalidMenuItemId) {
    return (
      <ScreenShell keyboardAvoiding={false} testID="customer-dish-detail-invalid">
        <TerminalState
          title="Dish unavailable"
          description="This dish link is invalid."
          actionLabel="Go back"
          onAction={() => navigation.goBack()}
        />
      </ScreenShell>
    );
  }

  if (detail.sessionRequired) {
    return (
      <ScreenShell keyboardAvoiding={false} testID="customer-dish-detail-session-required">
        <TerminalState
          title="Sign in required"
          description="Your customer session is required to view this dish."
          actionLabel="Go back"
          onAction={() => navigation.goBack()}
        />
      </ScreenShell>
    );
  }

  if (detail.isPending && !dish) {
    return (
      <ScreenShell keyboardAvoiding={false} testID="customer-dish-detail-loading">
        <DetailSkeleton />
      </ScreenShell>
    );
  }

  if (!dish && queryError?.code === DISH_UNAVAILABLE_CODE) {
    return (
      <ScreenShell keyboardAvoiding={false} testID="customer-dish-detail-unavailable">
        <TerminalState
          title="Not available right now"
          description={queryError.message}
          actionLabel="Go back"
          onAction={() => navigation.goBack()}
        />
      </ScreenShell>
    );
  }

  if (!dish) {
    return (
      <ScreenShell keyboardAvoiding={false} testID="customer-dish-detail-error">
        <TerminalState
          illustration="loadError"
          title={offline ? 'You appear to be offline' : 'Dish details could not be loaded'}
          description={queryError?.message ?? 'Try again to load this dish.'}
          actionLabel="Try again"
          onAction={() => detail.refetch()}
          secondaryActionLabel="Go back"
          onSecondaryAction={() => navigation.goBack()}
        />
      </ScreenShell>
    );
  }

  const kitchenName = dish.kitchen.displayName ?? dish.kitchen.kitchenName;
  const kitchenLocation = [dish.kitchen.areaName, dish.kitchen.city]
    .filter(Boolean)
    .join(', ');
  const spice = spiceLabel(dish.spiceLevel);
  const hasImages = dish.images.length > 0;
  const glassIconColor = hasImages ? colors.white : colors.espressoBrown;
  const glassIconShadow = hasImages ? photoGlassShadow : undefined;
  const facts: DishFact[] = [];
  if (dish.preparationTimeMinutes) {
    facts.push({icon: 'clock-outline', value: `${dish.preparationTimeMinutes} min`, label: 'Prep time'});
  }
  if (dish.servesCount) {
    facts.push({icon: 'account-outline', value: String(dish.servesCount), label: 'Serves'});
  }
  if (spice) {
    facts.push({icon: 'chili-mild', value: spice, label: 'Spice'});
  }
  if (dish.unitPackageWeightGrams) {
    facts.push({icon: 'package-variant-closed', value: `${dish.unitPackageWeightGrams} g`, label: 'Pack'});
  }
  const kitchenMenu = kitchenProfile.data?.menuItems ?? [];
  const moreDishes = kitchenMenu.filter(item => item.id !== dish.id).slice(0, 10);

  const openKitchen = () => {
    const state = navigation.getState();
    if (kitchenNavigationAction(state.routes, state.index, dish.kitchen.id) === 'back') {
      navigation.goBack();
      return;
    }
    navigation.dispatch(
      StackActions.replace('CustomerKitchenProfile', {kitchenId: dish.kitchen.id}),
    );
  };

  const renderStepper = () => {
    const lessOff = purchaseBusy || (!cartLine && firstQuantity <= 1);
    const moreOff = purchaseBusy || !canAddMore;
    return (
      <View
        accessibilityLabel={`${dish.itemName} quantity ${shownQuantity}`}
        style={styles.quantitySelector}>
        <Pressable
          accessibilityLabel={`Decrease ${dish.itemName} quantity`}
          accessibilityRole="button"
          accessibilityState={{disabled: lessOff}}
          disabled={lessOff}
          hitSlop={spacing.xxs}
          onPress={cartLine ? decreaseQuantity : () => setFirstQuantity(value => Math.max(1, value - 1))}
          style={({pressed}) => [
            styles.quantityButton,
            pressed && styles.quantityButtonPressed,
            !purchaseBusy && lessOff && styles.disabled,
          ]}>
          <Text style={styles.quantityButtonText}>−</Text>
        </Pressable>
        <Text accessibilityLiveRegion="polite" style={styles.quantityText}>
          {shownQuantity}
        </Text>
        <Pressable
          accessibilityLabel={`Increase ${dish.itemName} quantity`}
          accessibilityRole="button"
          accessibilityState={{disabled: moreOff}}
          disabled={moreOff}
          hitSlop={spacing.xxs}
          onPress={cartLine ? revalidateAndIncrease : () => setFirstQuantity(value => value + 1)}
          style={({pressed}) => [
            styles.quantityButton,
            pressed && styles.quantityButtonPressed,
            !purchaseBusy && moreOff && styles.disabled,
          ]}>
          <Text style={styles.quantityButtonText}>+</Text>
        </Pressable>
      </View>
    );
  };

  // The dish's price with its picks, for the number of portions shown.
  const totalLabel = formatDishDetailPrice((choices.unitPaise * shownQuantity) / 100, dish.price.currency);

  const renderPurchaseControl = () =>
    // A dish with choices is added from the bar at the bottom, after the choices.
    choices.options ? null : cartLine ? (
      renderStepper()
    ) : (
      <Button
        disabled={!sellable}
        label="Add"
        accessibilityLabel={`Add ${dish.itemName} to cart`}
        accessibilityHint="Checks the latest availability and price before adding"
        loading={purchaseBusy}
        onPress={revalidateAndIncrease}
        style={styles.addButton}
      />
    );

  return (
    <ScreenShell
      edges={['bottom']}
      keyboardAvoiding={false}
      testID="customer-dish-detail">
      <View style={styles.screen}>
        <Animated.ScrollView
          ref={scrollRef}
          keyboardDismissMode="on-drag"
          // A sheet opened from this page is its child: without this, a first tap in the sheet only closes the keyboard.
          keyboardShouldPersistTaps="handled"
          // Android's stretch on a pull past the top stays frozen when the sheet's own drag takes the touch: a white strip above the photo.
          overScrollMode="never"
          scrollEventThrottle={16}
          refreshControl={
            <RefreshControl
              colors={[colors.flameRed]}
              onRefresh={() => detail.refetch()}
              refreshing={detail.isRefetching && !revalidating}
              tintColor={colors.flameRed}
            />
          }
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}>
          <View style={styles.heroFrame}>
            {hasImages ? (
              <BlurTargetView ref={heroTarget} style={{width: galleryWidth, height: HERO_HEIGHT}}>
                <FlatList
                  ref={galleryRef}
                  data={dish.images}
                  getItemLayout={(_, index) => ({
                    length: galleryWidth,
                    offset: galleryWidth * index,
                    index,
                  })}
                  horizontal
                  initialNumToRender={1}
                  keyExtractor={image => image.id}
                  maxToRenderPerBatch={2}
                  onMomentumScrollEnd={handleGalleryScrollEnd}
                  pagingEnabled
                  renderItem={({item: image, index}) => (
                    <Image
                      accessibilityIgnoresInvertColors
                      accessibilityLabel={`${dish.itemName} image ${index + 1}`}
                      source={{uri: image.url}}
                      resizeMethod="resize"
                      resizeMode="cover"
                      style={[styles.heroImage, {width: galleryWidth}]}
                    />
                  )}
                  showsHorizontalScrollIndicator={false}
                  windowSize={3}
                />
              </BlurTargetView>
            ) : (
              <View style={styles.heroFallback}>
                <Text style={styles.heroFallbackCategory}>{menuCategoryLabel(dish.category)}</Text>
                <Text style={styles.heroFallbackTitle}>{dish.itemName}</Text>
              </View>
            )}

            {dish.images.length > 1 ? (
              <View
                accessibilityLabel={`Image ${galleryIndex + 1} of ${dish.images.length}`}
                pointerEvents="none"
                style={styles.heroDots}>
                {dish.images.map((image, index) => (
                  <View
                    key={image.id}
                    style={[styles.heroDot, index === galleryIndex && styles.heroDotActive]}
                  />
                ))}
              </View>
            ) : null}

            <LiquidGlassSurface
              appearance="home"
              blurTarget={hasImages ? heroTarget : undefined}
              style={[styles.glassButton, styles.glassClose]}>
              <Pressable
                accessibilityLabel="Close dish details"
                accessibilityRole="button"
                hitSlop={spacing.xs}
                onPress={() => navigation.goBack()}
                style={({pressed}) => [styles.glassPressable, pressed && styles.pressed]}>
                <MaterialDesignIcons name="chevron-down" size={iconSize.md} color={glassIconColor} style={glassIconShadow} />
              </Pressable>
            </LiquidGlassSurface>

            <View style={styles.heroActions}>
              <LiquidGlassSurface
                appearance="home"
                blurTarget={hasImages ? heroTarget : undefined}
                style={styles.glassButton}>
                <Pressable
                  accessibilityLabel={favorite ? 'Remove dish from favorites' : 'Save dish to favorites'}
                  accessibilityRole="button"
                  accessibilityState={{selected: favorite, disabled: favoriteBusy}}
                  disabled={favoriteBusy}
                  hitSlop={spacing.xs}
                  onPress={handleFavorite}
                  style={({pressed}) => [
                    styles.glassPressable,
                    pressed && !favoriteBusy && styles.pressed,
                    favoriteBusy && styles.disabled,
                  ]}>
                  <MaterialDesignIcons
                    name={favorite ? 'heart' : 'heart-outline'}
                    size={iconSize.md}
                    color={favorite ? colors.flameRed : glassIconColor}
                    style={favorite ? undefined : glassIconShadow}
                  />
                </Pressable>
              </LiquidGlassSurface>
              <LiquidGlassSurface
                appearance="home"
                blurTarget={hasImages ? heroTarget : undefined}
                style={styles.glassButton}>
                <Pressable
                  accessibilityLabel="Share dish"
                  accessibilityRole="button"
                  accessibilityState={{busy: sharing}}
                  disabled={sharing}
                  hitSlop={spacing.xs}
                  onPress={handleShare}
                  style={({pressed}) => [
                    styles.glassPressable,
                    pressed && !sharing && styles.pressed,
                    sharing && styles.disabled,
                  ]}>
                  <MaterialDesignIcons name="share-variant-outline" size={iconSize.md} color={glassIconColor} style={glassIconShadow} />
                </Pressable>
              </LiquidGlassSurface>
              {listsOn ? (
                <LiquidGlassSurface
                  appearance="home"
                  blurTarget={hasImages ? heroTarget : undefined}
                  style={styles.glassButton}>
                  <Pressable
                    accessibilityLabel="Add dish to a list"
                    accessibilityRole="button"
                    hitSlop={spacing.xs}
                    onPress={() => setAddingToList(true)}
                    style={({pressed}) => [styles.glassPressable, pressed && styles.pressed]}>
                    <MaterialDesignIcons name="playlist-plus" size={iconSize.md} color={glassIconColor} style={glassIconShadow} />
                  </Pressable>
                </LiquidGlassSurface>
              ) : null}
            </View>
          </View>

          <View style={styles.content}>
            {interactionNotice ? (
              <RecoverableErrorBanner message={interactionNotice} style={styles.notice} />
            ) : null}
            {queryError ? (
              offline ? (
                <OfflineNotice
                  message={queryError.message}
                  onRetry={() => detail.refetch()}
                  style={styles.notice}
                />
              ) : (
                <RecoverableErrorBanner
                  message={queryError.message}
                  onRetry={() => detail.refetch()}
                  style={styles.notice}
                />
              )
            ) : null}

            <View style={styles.tagRow}>
              <FoodTypePill foodType={dish.foodType} />
              <View style={styles.categoryChip}>
                <Text numberOfLines={1} style={styles.categoryChipText}>
                  {menuCategoryLabel(dish.category)}
                </Text>
              </View>
              {choices.meal ? (
                <View style={[styles.categoryChip, styles.servingChip]}>
                  <Text numberOfLines={1} style={[styles.categoryChipText, styles.servingChipText]}>
                    Serving now · {MEAL_NAMES[choices.meal]}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={[styles.titleRow, stackPurchaseActions && styles.titleRowStacked]}>
              <View style={styles.titleCopy}>
                <Text accessibilityRole="header" style={styles.title}>
                  {dish.itemName}
                </Text>
                <Text style={styles.titlePrice}>
                  {formatDishDetailPrice(dish.price.amount, dish.price.currency)}
                </Text>
              </View>
              {renderPurchaseControl()}
            </View>

            {purchaseMessage ? (
              <Text accessibilityLiveRegion="polite" style={styles.purchaseMessage}>
                {purchaseMessage}
              </Text>
            ) : null}
            {revalidating ? (
              <View style={styles.revalidatingRow}>
                <ActivityIndicator color={colors.flameRed} size="small" />
                <Text style={styles.revalidatingText}>Checking latest details…</Text>
              </View>
            ) : null}
            {batch ? (
              <View
                accessibilityLabel={[batch.text, batch.orderBy].filter(Boolean).join('. ')}
                accessible
                style={styles.batchRow}
                testID="dish-batch">
                <View style={[styles.categoryChip, batch.canOrder ? styles.servingChip : styles.closedChip]}>
                  <Text style={[styles.categoryChipText, batch.canOrder ? styles.servingChipText : styles.closedChipText]}>
                    {batch.text}
                  </Text>
                </View>
                {batch.orderBy ? <Text style={styles.batchOrderBy}>{batch.orderBy}</Text> : null}
              </View>
            ) : null}

            {choices.failed ? (
              <RecoverableErrorBanner
                message="We couldn’t check this dish’s choices and meal hours."
                onRetry={choices.reload}
                style={styles.choiceNotice}
              />
            ) : null}
            {choices.options || choices.hoursText ? (
              <View style={styles.choices}>
                {choices.options ? (
                  <ChoiceGroups
                    basePaise={basePaise}
                    disabled={purchaseBusy}
                    onChange={choices.setPicks}
                    options={choices.options}
                    picks={choices.picks}
                  />
                ) : null}
                {choices.refusal ? (
                  <Text accessibilityLiveRegion="polite" style={styles.choiceRefusal}>
                    {choices.refusal}
                  </Text>
                ) : null}
                {choices.hoursText ? <MealHoursNote text={choices.hoursText} /> : null}
                {choices.options && choices.remember.available ? (
                  <Pressable
                    accessibilityLabel="Remember my choices"
                    accessibilityRole="checkbox"
                    accessibilityState={{checked: choices.remember.on}}
                    onPress={choices.remember.toggle}
                    style={({pressed}) => [styles.rememberRow, pressed && styles.pressed]}>
                    <ChoiceMark on={choices.remember.on} />
                    <View style={styles.rememberCopy}>
                      <Text style={styles.rememberTitle}>Remember my choices</Text>
                      <Text style={styles.rememberHint}>{rememberText(choices.options, choices.picks)}</Text>
                    </View>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {facts.length > 0 ? (
              <View style={styles.factRow}>
                {facts.map((fact, index) => (
                  <View key={fact.label} style={[styles.fact, index > 0 && styles.factDivider]}>
                    <View style={styles.factIcon}>
                      <MaterialDesignIcons
                        name={fact.icon}
                        size={iconSize.sm}
                        color={colors.flameRedAccessible}
                      />
                    </View>
                    <Text numberOfLines={1} style={styles.factValue}>
                      {fact.value}
                    </Text>
                    <Text style={styles.factLabel}>{fact.label}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            <DishFoodFactsCard menuItemId={route.params.menuItemId} />

            <Pressable
              accessibilityHint="Closes this dish and opens the kitchen page"
              accessibilityLabel={`View ${kitchenName} kitchen`}
              accessibilityRole="button"
              onPress={openKitchen}
              style={({pressed}) => [styles.kitchenCard, pressed && styles.pressed]}>
              <Text style={styles.kitchenLabel}>PREPARED BY</Text>
              <View style={styles.kitchenRow}>
                <View style={styles.kitchenAvatar}>
                  <CustomerChefFace
                    url={kitchenProfile.data?.chefPhotoUrl}
                    fallback={
                      <Text style={styles.kitchenAvatarText}>
                        {getKitchenInitials({kitchenName})}
                      </Text>
                    }
                  />
                </View>
                <View style={styles.kitchenCopy}>
                  <Text numberOfLines={1} style={styles.kitchenName}>
                    {kitchenName}
                  </Text>
                  {kitchenLocation ? (
                    <Text numberOfLines={1} style={styles.kitchenMeta}>
                      {kitchenLocation}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.kitchenChevron}>
                  <MaterialDesignIcons name="chevron-right" size={iconSize.sm} color={colors.espressoBrown} />
                </View>
              </View>
              {dish.kitchen.description ? (
                <Text numberOfLines={2} style={styles.kitchenTagline}>
                  “{dish.kitchen.description}”
                </Text>
              ) : null}
              <View style={styles.kitchenFooter}>
                <Text style={styles.kitchenFooterMeta}>
                  {kitchenMenu.length > 0
                    ? `${kitchenMenu.length} ${kitchenMenu.length === 1 ? 'dish' : 'dishes'} on the menu`
                    : ''}
                </Text>
                <View style={styles.kitchenFooterAction}>
                  <Text style={styles.kitchenFooterActionText}>View kitchen</Text>
                  <MaterialDesignIcons name="arrow-right" size={iconSize.xs} color={colors.flameRedAccessible} />
                </View>
              </View>
            </Pressable>
            <ReportLink name={dish.itemName} targetId={route.params.menuItemId} targetType="DISH" />

            {moreDishes.length > 0 ? (
              <View style={styles.moreSection}>
                <Text accessibilityRole="header" style={styles.sectionTitle}>
                  More from this kitchen
                </Text>
                <ScrollView
                  horizontal
                  nestedScrollEnabled
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.moreRail}>
                  {moreDishes.map(item => {
                    const image = item.images.find(entry => entry.primary) ?? item.images[0];
                    const itemPrice = formatDishDetailPrice(item.price.amount, item.price.currency);
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityHint="Shows this dish"
                        accessibilityLabel={`${item.itemName}, ${itemPrice}`}
                        accessibilityRole="button"
                        onPress={() => navigation.setParams({menuItemId: item.id})}
                        style={({pressed}) => [styles.moreCard, pressed && styles.pressed]}>
                        {image ? (
                          <Image
                            accessibilityIgnoresInvertColors
                            source={{uri: image.url}}
                            resizeMode="cover"
                            style={styles.moreImage}
                          />
                        ) : (
                          <View style={[styles.moreImage, styles.moreImageFallback]}>
                            <MaterialDesignIcons
                              name="silverware-fork-knife"
                              size={iconSize.md}
                              color={colors.textSecondary}
                            />
                          </View>
                        )}
                        <View style={styles.moreBody}>
                          <Text numberOfLines={1} style={styles.moreName}>
                            {item.itemName}
                          </Text>
                          <Text style={styles.morePrice}>{itemPrice}</Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}

            {dish.thermoboxRequired ? (
              <View style={styles.note}>
                <MaterialDesignIcons name="thermometer" size={iconSize.sm} color={colors.espressoBrown} />
                <Text style={styles.noteText}>Packed in a thermobox so it reaches you hot.</Text>
              </View>
            ) : null}
          </View>
        </Animated.ScrollView>
        {choices.options ? (
          <View style={styles.choiceBar} testID="dish-choice-bar">
            {renderStepper()}
            <Button
              accessibilityHint={cartLine ? 'Closes this dish' : 'Checks the latest availability and price before adding'}
              disabled={Boolean(choices.missing) || (!cartLine && !sellable)}
              label={choices.missing ? `Choose ${choices.missing}` : `${cartLine ? 'Done' : 'Add'} · ${totalLabel}`}
              loading={purchaseBusy}
              onPress={
                cartLine
                  ? () => {
                      choices.save();
                      navigation.goBack();
                    }
                  : revalidateAndIncrease
              }
              style={styles.choiceBarButton}
            />
          </View>
        ) : null}
      </View>
      {listsOn ? (
        <AddToListSheet menuItemId={route.params.menuItemId} onClose={() => setAddingToList(false)} visible={addingToList} />
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.surfaceBase},
  pressed: {opacity: 0.72},
  disabled: {opacity: 0.45},
  scrollContent: {paddingBottom: spacing.xl},
  heroFrame: {position: 'relative'},
  heroImage: {height: HERO_HEIGHT, backgroundColor: colors.surfaceMuted},
  heroFallback: {
    height: HERO_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    backgroundColor: colors.cream,
  },
  heroFallbackCategory: {
    color: colors.flameRed,
    fontSize: typography.small,
    fontWeight: fontWeight.bold,
  },
  heroFallbackTitle: {
    marginTop: spacing.sm,
    color: colors.espressoBrown,
    fontSize: typography.hero,
    fontWeight: fontWeight.extrabold,
    textAlign: 'center',
  },
  heroDots: {
    position: 'absolute',
    bottom: spacing.sm,
    alignSelf: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  heroDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.6)',
  },
  heroDotActive: {width: 16, backgroundColor: colors.white},
  glassButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  glassClose: {position: 'absolute', top: spacing.lg, left: spacing.sm},
  glassPressable: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroActions: {
    position: 'absolute',
    top: spacing.lg,
    right: spacing.sm,
    flexDirection: 'row',
    gap: spacing.xs,
  },
  content: {paddingHorizontal: spacing.md, paddingTop: spacing.md},
  notice: {marginBottom: spacing.sm},
  tagRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs},
  categoryChip: {
    flexShrink: 1,
    minHeight: 26,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  categoryChipText: {
    color: colors.espressoBrown,
    fontSize: typography.small,
    fontWeight: fontWeight.medium,
  },
  servingChip: {backgroundColor: colors.successSoft},
  servingChipText: {color: colors.successText},
  closedChip: {backgroundColor: colors.warningSoft},
  closedChipText: {color: colors.warningText},
  batchRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs, marginTop: spacing.sm},
  batchOrderBy: {color: colors.textSecondary, fontSize: typography.small},
  choices: {gap: spacing.lg, marginTop: spacing.lg},
  choiceNotice: {marginTop: spacing.sm},
  choiceRefusal: {color: colors.error, fontSize: typography.small},
  rememberRow: {minHeight: touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  rememberCopy: {flex: 1, gap: spacing.xxs},
  rememberTitle: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.semibold},
  rememberHint: {color: colors.textSecondary, fontSize: typography.small},
  choiceBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: borderWidth.standard,
    borderTopColor: colors.border,
    backgroundColor: colors.white,
  },
  choiceBarButton: {flex: 1},
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  titleRowStacked: {flexDirection: 'column', alignItems: 'stretch', gap: spacing.xs},
  titleCopy: {flex: 1, minWidth: 0},
  title: {
    color: colors.espressoBrown,
    fontSize: typography.hero,
    fontWeight: fontWeight.extrabold,
  },
  titlePrice: {
    marginTop: spacing.xxs,
    color: colors.espressoBrown,
    fontSize: typography.heading,
    fontWeight: fontWeight.extrabold,
  },
  addButton: {
    minHeight: touchTarget.minimum,
    minWidth: 96,
    paddingHorizontal: spacing.md,
  },
  quantitySelector: {
    width: 116,
    minHeight: touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: borderWidth.standard,
    borderColor: colors.flameRed,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.white,
  },
  quantityButton: {
    width: 38,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quantityButtonPressed: {backgroundColor: colors.surfaceMuted},
  quantityButtonText: {
    color: colors.flameRed,
    fontSize: typography.heading,
    fontWeight: fontWeight.bold,
  },
  quantityText: {
    minWidth: 24,
    textAlign: 'center',
    color: colors.espressoBrown,
    fontSize: typography.body,
    fontWeight: fontWeight.bold,
  },
  purchaseMessage: {
    marginTop: spacing.xs,
    color: colors.error,
    fontSize: typography.small,
  },
  revalidatingRow: {
    marginTop: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  revalidatingText: {color: colors.textSecondary, fontSize: typography.tiny},
  factRow: {
    flexDirection: 'row',
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xxs,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    borderRadius: radius.lg,
  },
  fact: {flex: 1, alignItems: 'center', paddingHorizontal: spacing.xxs},
  factDivider: {borderLeftWidth: borderWidth.standard, borderLeftColor: colors.border},
  factIcon: {
    width: 34,
    height: 34,
    marginBottom: spacing.xxs,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  factValue: {
    color: colors.espressoBrown,
    fontSize: typography.small,
    fontWeight: fontWeight.bold,
  },
  factLabel: {color: colors.textSecondary, fontSize: typography.tiny},
  kitchenCard: {
    marginTop: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
    ...elevation.card,
  },
  kitchenLabel: {
    color: colors.textSecondary,
    fontSize: typography.tiny,
    fontWeight: fontWeight.bold,
    letterSpacing: 0.8,
  },
  kitchenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  kitchenAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cream,
  },
  kitchenAvatarText: {
    color: colors.flameRed,
    fontSize: typography.heading,
    fontWeight: fontWeight.extrabold,
  },
  kitchenCopy: {flex: 1, minWidth: 0},
  kitchenName: {
    color: colors.espressoBrown,
    fontSize: typography.button,
    fontWeight: fontWeight.bold,
  },
  kitchenMeta: {
    marginTop: 2,
    color: colors.textSecondary,
    fontSize: typography.small,
  },
  kitchenChevron: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  kitchenTagline: {
    marginTop: spacing.xs,
    color: colors.textPrimary,
    fontSize: typography.small,
    fontStyle: 'italic',
  },
  kitchenFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: borderWidth.standard,
    borderTopColor: colors.border,
  },
  kitchenFooterMeta: {flex: 1, color: colors.textSecondary, fontSize: typography.small},
  kitchenFooterAction: {flexDirection: 'row', alignItems: 'center', gap: 2},
  kitchenFooterActionText: {
    color: colors.flameRedAccessible,
    fontSize: typography.small,
    fontWeight: fontWeight.bold,
  },
  moreSection: {marginTop: spacing.lg},
  sectionTitle: {
    color: colors.espressoBrown,
    fontSize: typography.heading,
    fontWeight: fontWeight.bold,
  },
  moreRail: {gap: spacing.xs, paddingTop: spacing.xs, paddingRight: spacing.md},
  moreCard: {
    width: 136,
    overflow: 'hidden',
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  moreImage: {width: '100%', height: 92, backgroundColor: colors.surfaceMuted},
  moreImageFallback: {alignItems: 'center', justifyContent: 'center'},
  moreBody: {paddingHorizontal: spacing.xs, paddingVertical: spacing.xs},
  moreName: {
    color: colors.espressoBrown,
    fontSize: typography.small,
    fontWeight: fontWeight.semibold,
  },
  morePrice: {
    marginTop: 2,
    color: colors.espressoBrown,
    fontSize: typography.small,
    fontWeight: fontWeight.bold,
  },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  noteText: {flex: 1, color: colors.textSecondary, fontSize: typography.small},
  skeletonWrap: {flex: 1, padding: spacing.md, gap: spacing.md},
  skeletonMedia: {
    height: 280,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonTitle: {
    width: '72%',
    height: 28,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonLine: {
    width: '46%',
    height: 16,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonCard: {
    height: 100,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
});
