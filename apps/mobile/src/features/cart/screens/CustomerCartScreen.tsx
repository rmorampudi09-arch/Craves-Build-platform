import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {BottomTabNavigationProp} from '@react-navigation/bottom-tabs';
import type {NavigationProp} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useCustomerBottomNavScroll} from '../../../app/navigation/CustomerBottomNavController';
import type {
  CustomerCartStackParamList,
  CustomerDishDetailStackParamList,
  CustomerTabParamList,
} from '../../../app/navigation/types';
import {useAppDispatch, useAppSelector} from '../../../app/store/hooks';
import {
  colors,
  fontWeight,
  iconSize,
  radius,
  spacing,
  touchTarget,
  typography,
} from '../../../design/tokens';
import {Button} from '../../../shared/components/Button';
import {Icon} from '../../../shared/components/Icon';
import {
  RecoverableErrorBanner,
  TerminalState,
} from '../../../shared/components/LifecycleStates';
import {ScreenShell} from '../../../shared/components/ScreenShell';
import {DeletionPausedNotice} from '../../accountDeletion/components/DeletionPausedNotice';
import {isDeletionPaused} from '../../accountDeletion/domain/deletionModel';
import {CustomerEmptyState} from '../../customerEmptyStates/components/CustomerEmptyState';
import {customerEmptyStateAdapters} from '../../customerEmptyStates/customerEmptyStateAdapters';
import {CustomerLocationSelector} from '../../customerShell/components/CustomerLocationSelector';
import {useCustomerHeaderState} from '../../customerShell/hooks/useCustomerHeaderState';
import {FoodTypePill} from '../../customerSubscription/components/MealPlanUi';
import {checkoutSessionCoordinator} from '../../checkout/domain/checkoutSessionCoordinator';
import type {CheckoutSession} from '../../checkout/domain/checkoutTypes';
import {paymentHandoffCoordinator} from '../../payment/domain/paymentHandoffCoordinator';
import {
  clearPersistedPaymentIfTerminal,
  recoverPersistedPaymentAttempt,
} from '../../payment/domain/persistedPaymentRecovery';
import {paymentRecoveryCoordinator} from '../../payment/domain/paymentRecoveryCoordinator';
import {razorpayGateway} from '../../payment/gateway/razorpayGateway';
import {pendingPaymentAttemptStore} from '../../payment/storage/pendingPaymentAttemptStore';
import {buildCartSnapshotRequest, cartApi} from '../api/cartApi';
import {
  CART_PREFLIGHT_AVAILABLE,
  cartPreflightApi,
  cartPreflightMatchesSnapshot,
} from '../api/cartPreflightApi';
import {
  checkCartServiceability,
  type CartDiscoveryDish,
} from '../api/cartServiceabilityApi';
import {
  cartItemsToRestore,
  isCartLineInteractionDisabled,
  recoveredCheckoutMatchesCurrentCart,
} from '../cartInteractionPolicy';
import {cartSnapshotsRequireQuoteRefresh} from '../domain/cartDeliveryQuote';
import type {CartScreenItem, CartScreenModel} from '../domain/cartScreenModel';
import {resolveCartQuantityInteraction} from '../domain/cartScreenModel';
import {
  getCartItemInitial,
  groupCartItemsByKitchen,
  type CartKitchenSectionModel,
} from '../cartUiModel';
import {
  addCartItem,
  clearCart,
  removeCartItem,
  setCartItemQuantity,
  type CartMutationOutcome,
} from '../state/cartMutations';
import {isDefinitiveCartRejection} from '../domain/cartWriteRejection';
import {CustomerChefFace} from '../../customerShell/components/CustomerChefFace';
import {useCustomerOrderKitchenPresentationQuery} from '../../customerOrders/query/customerOrderCatalogQueries';
import {refreshCartSnapshot} from '../state/cartRefresh';
import {selectCartScreenModel} from '../state/cartSelectors';
import {cartActions} from '../state/cartSlice';
import {appSounds} from '../../../shared/sound/appSounds';
import {customerHaptics} from '../../../shared/haptics/customerHaptics';
import {formatCartMoney} from '../viewCartOverlayModel';
import {AppApiError} from '../../../core/http/apiError';
import {checkoutApi} from '../../checkout/api/checkoutApi';
import {checkoutPayableTotal} from '../../checkout/domain/checkoutTypes';
import {CouponCard} from '../../promotions/components/CouponCard';
import {CouponAppliedDialog, CouponsScreen} from '../../promotions/components/CouponsScreen';
import {
  checkoutCouponRefusal,
  couponRefusalIsTemporary,
  checkoutPromotion,
  droppedText,
  groupCoupons,
  PAY_LABELS,
  type CartCoupon,
} from '../../promotions/domain/couponModel';
import {useCartCoupons} from '../../promotions/useCartCoupons';
import {batchHoldKeeper} from '../../dishBatches/dishBatches';
import type {CartChoiceLine} from '../../menuOptions/domain/cartChoices';
import {dishPicks, markCheckoutRefusesOptions} from '../../menuOptions/state/dishPicks';
import {useCartChoices} from '../../menuOptions/state/useCartChoices';
import {OfficeMealCard} from '../../officeMeal/OfficeMealCard';
import {HELD_NOTE, officeMealRefusal, ONE_OF_TWO, useOfficeMeal} from '../../officeMeal/officeMeal';
import {ScheduleCard} from '../../scheduledOrders/components/ScheduleCard';
import {bookTime, useCheckoutSchedule} from '../../scheduledOrders/state/useCheckoutSchedule';
import {ChefNoteCard, useChefNote} from '../../tasteMemory/ChefNoteCard';

const DELIVERY_RADIUS_KM = 10;
type ServiceabilityState =
  | 'IDLE'
  | 'CHECKING'
  | 'SERVICEABLE'
  | 'UNSERVICEABLE'
  | 'ERROR';

type CartNavigation = NavigationProp<
  CustomerCartStackParamList & CustomerDishDetailStackParamList
>;

function spiceLabel(
  value: CartDiscoveryDish['spiceLevel'] | CartScreenItem['spiceLevel'],
): string | null {
  if (value === 'MILD') return 'Mild';
  if (value === 'MEDIUM') return 'Medium';
  if (value === 'SPICY') return 'Spicy';
  return null;
}

function kitchenInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.slice(0, 2).map(word => word[0]).join('') || '?').toUpperCase();
}

/** Saved labels can arrive as "HOME"; show "Home" but leave mixed-case names alone. */
function addressLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  return label === label.toUpperCase() ? label.charAt(0) + label.slice(1).toLowerCase() : label;
}

function isZeroMoney(money: CheckoutSession['platformFee']): boolean {
  return Number(money.amount) === 0;
}

/** The dish's price with what its picks add. */
function withExtra(money: CartScreenItem['unitPrice'], extraPaise = 0): CartScreenItem['unitPrice'] {
  return extraPaise ? {...money, amount: ((Math.round(Number(money.amount) * 100) + extraPaise) / 100).toFixed(2)} : money;
}

function CartLineRow({
  item,
  choice,
  discovery,
  onEditChoices,
  pending,
  onDecrease,
  onIncrease,
}: {
  item: CartScreenItem;
  choice?: CartChoiceLine;
  discovery?: CartDiscoveryDish;
  onEditChoices: (item: CartScreenItem) => void;
  pending: boolean;
  onDecrease: (item: CartScreenItem) => void;
  onIncrease: (item: CartScreenItem) => void;
}) {
  const imageUrl = discovery?.imageUrl ?? item.imageUrl;
  const serves = discovery?.servesCount ?? item.servesCount;
  const spice = spiceLabel(discovery?.spiceLevel ?? item.spiceLevel);
  const metadata = [spice, serves ? `Serves ${serves}` : null].filter(Boolean).join(' · ');

  return (
    <View style={styles.lineRow}>
      {imageUrl ? (
        <Image source={{uri: imageUrl}} resizeMode="cover" style={styles.lineImage} />
      ) : (
        <View style={styles.lineMediaFallback}>
          <Text style={styles.lineMediaInitial}>{getCartItemInitial(item.itemName)}</Text>
        </View>
      )}

      <View style={styles.lineBody}>
        <Text maxFontSizeMultiplier={1.1} numberOfLines={2} style={styles.lineName}>
          {item.itemName}
        </Text>
        <View style={styles.lineMetaRow}>
          <FoodTypePill foodType={discovery?.foodType ?? item.foodType} />
          {metadata ? (
            <Text numberOfLines={1} style={styles.lineMeta}>
              {metadata}
            </Text>
          ) : null}
        </View>
        {choice?.text ? <Text style={styles.lineChoices}>{choice.text}</Text> : null}
        {choice?.hasChoices ? (
          <Pressable
            accessibilityLabel={`${choice.text ? 'Change' : 'Pick'} choices for ${item.itemName}`}
            accessibilityRole="button"
            disabled={pending}
            hitSlop={spacing.xs}
            onPress={() => onEditChoices(item)}
            style={styles.lineChoicesLink}>
            <Text style={styles.changeText}>{choice.text ? 'Change choices' : 'Pick choices'}</Text>
          </Pressable>
        ) : null}
        <Text style={styles.linePrice}>{formatCartMoney(withExtra(item.unitPrice, choice?.extraPaise))}</Text>
      </View>

      <View style={styles.quantityControl}>
        <Pressable
          accessibilityLabel={
            item.quantity === 1 ? `Remove ${item.itemName}` : `Decrease ${item.itemName} quantity`
          }
          accessibilityRole="button"
          accessibilityState={{disabled: pending}}
          disabled={pending}
          onPress={() => onDecrease(item)}
          style={({pressed}) => [
            styles.quantityButton,
            pressed && !pending && styles.quantityButtonPressed,
            pending && styles.controlDisabled,
          ]}>
          <Text style={styles.quantitySymbol}>−</Text>
        </Pressable>
        <Text accessibilityLiveRegion="polite" style={styles.quantityValue}>
          {item.quantity}
        </Text>
        <Pressable
          accessibilityLabel={`Increase ${item.itemName} quantity`}
          accessibilityRole="button"
          accessibilityState={{disabled: pending}}
          disabled={pending}
          onPress={() => onIncrease(item)}
          style={({pressed}) => [
            styles.quantityButton,
            pressed && !pending && styles.quantityButtonPressed,
            pending && styles.controlDisabled,
          ]}>
          <Text style={styles.quantitySymbol}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

function KitchenHeader({
  section,
  onOpen,
}: {
  section: CartKitchenSectionModel;
  onOpen: () => void;
}) {
  const count = section.data.reduce((total, item) => total + item.quantity, 0);
  const kitchen = useCustomerOrderKitchenPresentationQuery(section.kitchenId);
  return (
    <Pressable
      accessibilityLabel={`Open ${section.kitchenName}`}
      accessibilityRole="button"
      onPress={onOpen}
      style={styles.kitchenHeader}>
      <View style={styles.kitchenAvatar}>
        <CustomerChefFace
          url={kitchen.data?.chefPhotoUrl}
          fallback={<Text style={styles.kitchenInitials}>{kitchenInitials(section.kitchenName)}</Text>}
        />
      </View>
      <View style={styles.kitchenCopy}>
        <Text numberOfLines={1} style={styles.kitchenName}>
          {section.kitchenName}
        </Text>
        <Text style={styles.kitchenCount}>
          {count} {count === 1 ? 'item' : 'items'}
        </Text>
      </View>
      <Icon name="chevron-right" size={iconSize.sm} color={colors.textSecondary} surface={false} />
    </Pressable>
  );
}

function KitchenFooter({onAddMore}: {onAddMore: () => void}) {
  return (
    <Pressable accessibilityRole="button" onPress={onAddMore} style={styles.kitchenFooter}>
      <Icon name="plus" size={iconSize.sm} color={colors.flameRedAccessible} surface={false} />
      <Text style={styles.addMoreText}>Add more from this kitchen</Text>
    </Pressable>
  );
}

function DeliveryCard({
  label,
  address,
  serviceability,
  estimatedMinutes,
  onChange,
}: {
  label: string | null;
  address: string | null;
  serviceability: ServiceabilityState;
  estimatedMinutes: number | null;
  onChange: () => void;
}) {
  const estimate =
    serviceability === 'CHECKING'
      ? 'Checking delivery…'
      : serviceability === 'UNSERVICEABLE'
        ? `Outside our ${DELIVERY_RADIUS_KM} km delivery area`
        : serviceability === 'ERROR'
          ? 'Delivery could not be checked'
          : serviceability === 'SERVICEABLE'
            ? estimatedMinutes
              ? `Arrives in about ${estimatedMinutes} min`
              : `Delivers within ${DELIVERY_RADIUS_KM} km`
            : 'Choose an address to check delivery';

  return (
    <View style={styles.card}>
      <View style={styles.deliveryRow}>
        <View style={styles.iconTile}>
          <Icon name="location" size={iconSize.md} color={colors.flameRedAccessible} surface={false} />
        </View>
        <View style={styles.deliveryCopy}>
          <Text style={styles.deliveryLabel}>{label ? `Deliver to ${label}` : 'Deliver to'}</Text>
          <Text numberOfLines={2} style={styles.deliveryAddress}>
            {address ?? 'No delivery address selected'}
          </Text>
        </View>
        <Pressable accessibilityRole="button" onPress={onChange} style={styles.changeButton}>
          <Text style={styles.changeText}>Change</Text>
        </Pressable>
      </View>
      <View style={styles.estimateRow}>
        <Icon
          name="clock"
          size={iconSize.xs}
          color={serviceability === 'UNSERVICEABLE' ? colors.error : colors.success}
          surface={false}
        />
        <Text
          style={[
            styles.estimateText,
            serviceability === 'UNSERVICEABLE' && styles.unserviceableText,
          ]}>
          {estimate}
        </Text>
      </View>
    </View>
  );
}

function OrderSummary({
  items,
  choices,
  onEdit,
}: {
  items: CartScreenItem[];
  choices: ReadonlyMap<string, CartChoiceLine>;
  onEdit: () => void;
}) {
  return (
    <View style={[styles.card, styles.orderCard]}>
      <View style={styles.orderHead}>
        <Text style={styles.cardTitle}>Your order</Text>
        <Pressable accessibilityLabel="Edit your order" accessibilityRole="button" onPress={onEdit}>
          <Text style={styles.changeText}>Edit</Text>
        </Pressable>
      </View>
      {items.map((item, index) => (
        <View key={item.lineId} style={[styles.orderRow, index > 0 && styles.rowDivider]}>
          <View style={styles.orderQuantity}>
            <Text style={styles.orderQuantityText}>{item.quantity}×</Text>
          </View>
          <View style={styles.deliveryCopy}>
            <Text style={styles.orderName}>{item.itemName}</Text>
            {choices.get(item.menuItemId)?.text ? (
              <Text style={styles.lineMeta}>{choices.get(item.menuItemId)?.text}</Text>
            ) : null}
          </View>
          <Text style={styles.orderPrice}>
            {formatCartMoney(withExtra(item.lineTotal, (choices.get(item.menuItemId)?.extraPaise ?? 0) * item.quantity))}
          </Text>
        </View>
      ))}
    </View>
  );
}

function BillRow({label, value, free = false}: {label: string; value: string; free?: boolean}) {
  return (
    <View style={styles.billRow}>
      <Text style={styles.billLabel}>{label}</Text>
      <Text style={[styles.billValue, free && styles.billFree]}>{value}</Text>
    </View>
  );
}

function CheckoutBill({checkout, couponLabel, companyName}: {checkout: CheckoutSession; couponLabel: string | null; companyName: string | null}) {
  return (
    <View style={[styles.card, styles.billCard]}>
      <BillRow label="Item total" value={formatCartMoney(checkout.foodSubtotal)} />
      <BillRow label="Delivery fee" value={formatCartMoney(checkout.deliveryFee)} />
      <BillRow
        label="Platform fee"
        value={isZeroMoney(checkout.platformFee) ? 'Free' : formatCartMoney(checkout.platformFee)}
        free={isZeroMoney(checkout.platformFee)}
      />
      <BillRow label="Taxes & GST" value={formatCartMoney(checkout.taxAmount)} />
      {checkout.promotionDiscount ? (
        <BillRow
          label={couponLabel ? `Coupon ${couponLabel}` : 'Coupon'}
          value={`−${formatCartMoney(checkout.promotionDiscount)}`}
          free
        />
      ) : null}
      {checkout.companyShare ? (
        <BillRow label={`${companyName ?? 'Your company'} pays`} value={`−${formatCartMoney(checkout.companyShare)}`} free />
      ) : null}
      <View style={styles.totalRow}>
        <Text style={styles.totalLabel}>To pay</Text>
        <Text style={styles.totalValue}>{formatCartMoney(checkoutPayableTotal(checkout))}</Text>
      </View>
    </View>
  );
}

function PaymentNotice({
  message,
  onCheckStatus,
}: {
  message: string;
  onCheckStatus?: () => void;
}) {
  return (
    <View accessibilityRole="alert" style={styles.paymentNotice}>
      <Icon name="alert" size={iconSize.sm} color={colors.warningText} surface={false} />
      <View style={styles.paymentNoticeCopy}>
        <Text style={styles.paymentNoticeText}>{message}</Text>
        {onCheckStatus ? (
          <Pressable accessibilityRole="button" onPress={onCheckStatus}>
            <Text style={styles.paymentNoticeAction}>Check payment status</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function CustomerCartScreen() {
  const navigation = useNavigation<CartNavigation>();
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();
  const model = useAppSelector(selectCartScreenModel);
  const snapshotStatus = useAppSelector(state => state.cart.snapshotStatus);
  const snapshotErrorCode = useAppSelector(state => state.cart.snapshotErrorCode);
  const mutations = useAppSelector(state => state.cart.mutations);
  const cartSnapshot = useAppSelector(state => state.cart.snapshot);
  const cartClientRevision = useAppSelector(state => state.cart.clientRevision);
  const authPhone = useAppSelector(state => state.auth.identity?.phoneNumber ?? null);
  const header = useCustomerHeaderState();
  const bottomNavScroll = useCustomerBottomNavScroll();
  const [locationSelectorVisible, setLocationSelectorVisible] = useState(false);
  const [interactionError, setInteractionError] = useState<string | null>(null);
  const [deletionPaused, setDeletionPaused] = useState(false);
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null);
  const cartListRef = useRef<SectionList<CartScreenItem, CartKitchenSectionModel>>(null);
  const checkoutPageRef = useRef<ScrollView>(null);
  // Messages sit at the top of the page, the button that causes them at the bottom: bring them into view.
  useEffect(() => {
    if (!interactionError && !paymentNotice) return;
    cartListRef.current?.getScrollResponder()?.scrollTo({y: 0, animated: true});
    checkoutPageRef.current?.scrollTo({y: 0, animated: true});
  }, [interactionError, paymentNotice]);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [serviceability, setServiceability] = useState<ServiceabilityState>('IDLE');
  const [estimatedMinutes, setEstimatedMinutes] = useState<number | null>(null);
  const [discoveryByMenuItem, setDiscoveryByMenuItem] = useState<
    Record<string, CartDiscoveryDish>
  >({});
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [paymentRecoveryActive, setPaymentRecoveryActive] = useState(false);
  const [checkoutReview, setCheckoutReview] = useState<CheckoutSession | null>(null);
  const [reviewCartModel, setReviewCartModel] = useState<CartScreenModel | null>(null);
  const activeCheckoutRef = useRef<CheckoutSession | null>(null);
  const couponItems = useMemo(
    () => (cartSnapshot?.lines ?? []).map(line => ({menuItemId: line.menuItemId, quantity: line.quantity})),
    [cartSnapshot?.lines],
  );
  const [couponsOpen, setCouponsOpen] = useState(false);
  const [justApplied, setJustApplied] = useState<CartCoupon | null>(null);
  /** Code (or title) of the coupon sent with the checkout on screen, for the bill line. */
  const [checkoutCouponLabel, setCheckoutCouponLabel] = useState<string | null>(null);
  /** The coupon sent with the checkout on screen: Back puts it on the cart again, without waiting for the list. */
  const checkoutCouponRef = useRef<{coupon: CartCoupon; payWith: ReturnType<typeof useCartCoupons>['payWith']} | null>(null);
  const checkoutInFlightRef = useRef(false);
  const persistedRecoveryRef = useRef<
    ReturnType<typeof recoverPersistedPaymentAttempt> | null
  >(null);
  const skipNextAutomaticPaymentRecoveryRef = useRef(false);

  const chefNote = useChefNote();
  const choices = useCartChoices((checkoutReview && reviewCartModel ? reviewCartModel : model)?.items ?? []);
  const {forget: forgetPicks, reload: reloadChoices} = choices;
  const staleRecoveredCheckout = Boolean(
    paymentRecoveryActive &&
      checkoutReview &&
      !recoveredCheckoutMatchesCurrentCart(checkoutReview, cartSnapshot, choices.extraPaise),
  );
  const visibleCheckoutReview = staleRecoveredCheckout ? null : checkoutReview;
  // An older unpaid bill that is not on screen must not take the coupon off the cart.
  const cartCoupons = useCartCoupons(couponItems, !visibleCheckoutReview, header.selectedLocation?.addressId ?? null);
  const {pick: pickCoupon, payWith} = cartCoupons;
  // Dish choices cannot share an order with a coupon (or a referral discount or company share): the choices win.
  const office = useOfficeMeal(couponItems, !visibleCheckoutReview && !choices.menuOptions);
  const {charge: companyCharge, turnOff: turnOfficeOff} = office;
  // While the company pays, the coupon waits: it is back on the cart when the office meal goes off.
  const coupon = choices.menuOptions || companyCharge ? null : cartCoupons.applied;

  // A company pays for meals ordered now, so its bill has no "Pick a time". The server does not check this.
  const schedule = useCheckoutSchedule(visibleCheckoutReview?.companyShare ? null : visibleCheckoutReview?.checkoutId ?? null);
  const visibleModel = visibleCheckoutReview && reviewCartModel ? reviewCartModel : model;
  const sections = useMemo(
    () => groupCartItemsByKitchen(visibleModel?.items ?? []),
    [visibleModel?.items],
  );
  const itemCount = useMemo(
    () => visibleModel?.items.reduce((total, item) => total + item.quantity, 0) ?? 0,
    [visibleModel?.items],
  );

  const refreshCart = useCallback(async () => {
    setRefreshError(null);
    const outcome = await dispatch(refreshCartSnapshot());
    if (outcome.status === 'FAILED') setRefreshError(outcome.error.message);
  }, [dispatch]);

  const openOrderConfirmation = useCallback(
    (checkout: CheckoutSession) => {
      // Only called once Craves has verified the payment.
      void appSounds.play('orderPlaced');
      void customerHaptics.orderPlaced();
      forgetPicks();
      const tabs = navigation.getParent<BottomTabNavigationProp<CustomerTabParamList>>();
      if (!tabs) return false;

      if (checkout.orders.length === 1) {
        tabs.navigate('Orders', {
          screen: 'CustomerOrderDetail',
          params: {orderId: checkout.orders[0].orderId},
          // Keeps My Orders under the new order for Back and the tab.
          initial: false,
        });
      } else {
        tabs.navigate('Orders', {screen: 'CustomerOrdersRoot'});
      }
      return true;
    },
    [forgetPicks, navigation],
  );

  const reconcileInterruptedPayment = useCallback(
    (showSuccessAlert: boolean) => {
      if (persistedRecoveryRef.current) return persistedRecoveryRef.current;

      const task = (async () => {
        try {
          const recovery = await recoverPersistedPaymentAttempt();
          if (!recovery) {
            setPaymentRecoveryActive(false);
            if (!activeCheckoutRef.current) {
              setCheckoutReview(null);
              setReviewCartModel(null);
              setPaymentNotice(null);
            }
            return null;
          }

          const active =
            recovery.outcome === 'PENDING' || recovery.outcome === 'RECONCILING';
          setPaymentRecoveryActive(active);
          setCheckoutReview(active ? recovery.checkout : null);
          activeCheckoutRef.current =
            recovery.outcome === 'PENDING' ? recovery.checkout : null;
          if (!active) setReviewCartModel(null);

          if (recovery.outcome === 'SUCCEEDED') {
            setPaymentNotice(null);
            setCheckoutReview(null);
            await refreshCart();
            const opened = openOrderConfirmation(recovery.checkout);
            if (showSuccessAlert && !opened) {
              Alert.alert(
                'Payment successful',
                'Your interrupted payment was verified by Craves.',
              );
            }
          } else if (recovery.outcome === 'RECONCILING') {
            setPaymentNotice(
              'A previous payment is still being confirmed by Craves. Check its status before paying again.',
            );
          } else if (recovery.outcome === 'PENDING') {
            setPaymentNotice(
              'Your last payment was not completed.',
            );
          } else {
            setCheckoutReview(null);
            setPaymentNotice(
              'Your previous payment did not complete. You can safely update your cart or try checkout again.',
            );
          }
          return recovery;
        } catch (error) {
          setPaymentRecoveryActive(true);
          setPaymentNotice(
            'Craves could not verify your previous payment yet. Check its status before starting another payment.',
          );
          throw error;
        }
      })();

      persistedRecoveryRef.current = task;
      void task
        .finally(() => {
          if (persistedRecoveryRef.current === task) persistedRecoveryRef.current = null;
        })
        .catch(() => undefined);
      return task;
    },
    [openOrderConfirmation, refreshCart],
  );

  const handlePaymentStatusCheck = useCallback(async () => {
    setInteractionError(null);
    setDeletionPaused(false);
    try {
      await reconcileInterruptedPayment(false);
    } catch {
      // The recovery function owns the user-facing payment status message.
    }
  }, [reconcileInterruptedPayment]);

  useEffect(() => {
    if (snapshotStatus === 'UNINITIALIZED') refreshCart();
  }, [refreshCart, snapshotStatus]);

  useEffect(() => {
    if (!checkoutBusy) {
      if (skipNextAutomaticPaymentRecoveryRef.current) {
        skipNextAutomaticPaymentRecoveryRef.current = false;
      } else {
        void reconcileInterruptedPayment(true).catch(() => undefined);
      }
    }
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active' && !checkoutBusy) {
        void reconcileInterruptedPayment(true).catch(() => undefined);
      }
    });
    return () => subscription.remove();
  }, [checkoutBusy, reconcileInterruptedPayment]);

  const verifyServiceability = useCallback(async () => {
    const location = header.selectedLocation;
    if (!model || !location || model.items.length === 0) {
      setServiceability('IDLE');
      setEstimatedMinutes(null);
      setDiscoveryByMenuItem({});
      return false;
    }

    setServiceability('CHECKING');
    try {
      const result = await checkCartServiceability(
        location.latitude,
        location.longitude,
        model.items.map(item => item.kitchenId),
      );
      const nextMap: Record<string, CartDiscoveryDish> = {};
      result.dishes.forEach(dish => {
        if (model.items.some(item => item.menuItemId === dish.menuItemId)) {
          nextMap[dish.menuItemId] = dish;
        }
      });
      setDiscoveryByMenuItem(nextMap);
      setEstimatedMinutes(result.estimatedMinutes);
      setServiceability(result.serviceable ? 'SERVICEABLE' : 'UNSERVICEABLE');
      return result.serviceable;
    } catch {
      setServiceability('ERROR');
      setEstimatedMinutes(null);
      return false;
    }
  }, [header.selectedLocation, model]);

  useEffect(() => {
    verifyServiceability();
  }, [verifyServiceability]);

  const exploreHomeChefs = useCallback(() => {
    const tabs = navigation.getParent<BottomTabNavigationProp<CustomerTabParamList>>();
    if (tabs) tabs.navigate('Chefs');
    else navigation.goBack();
  }, [navigation]);

  // Meal plans live in the Home stack, whichever tab this cart is in.
  const openMealPlans = useCallback(() => {
    navigation
      .getParent<BottomTabNavigationProp<CustomerTabParamList>>()
      ?.navigate('Home', {screen: 'CustomerSettingsSubscription', initial: false});
  }, [navigation]);

  const handleMutationOutcome = useCallback((outcome: CartMutationOutcome) => {
    if (outcome.status === 'FAILED') setInteractionError(outcome.error.message);
  }, []);

  const updateQuantity = useCallback(
    (item: CartScreenItem, targetQuantity: number) => {
      const interaction = resolveCartQuantityInteraction(targetQuantity);
      setInteractionError(null);
      setDeletionPaused(false);
      activeCheckoutRef.current = null;
      if (interaction.kind === 'INVALID') {
        setInteractionError('Choose a valid cart quantity.');
        return;
      }
      if (interaction.kind === 'REMOVE') {
        Alert.alert(
          'Remove this item?',
          `${item.itemName} will be removed from your cart.`,
          [
            {text: 'Keep item', style: 'cancel'},
            {
              text: 'Remove',
              style: 'destructive',
              onPress: () => {
                dishPicks.forget([item.menuItemId]).catch(() => undefined);
                dispatch(removeCartItem({lineId: item.lineId})).then(
                  handleMutationOutcome,
                );
              },
            },
          ],
        );
        return;
      }
      dispatch(
        setCartItemQuantity({lineId: item.lineId, quantity: interaction.quantity}),
      ).then(handleMutationOutcome);
    },
    [dispatch, handleMutationOutcome],
  );

  const requestClearCart = useCallback(() => {
    if (!cartSnapshot || cartSnapshot.lines.length === 0 || clearBusy || checkoutBusy || paymentRecoveryActive) return;
    const expectedSnapshot = cartSnapshot;
    Alert.alert(
      'Clear your cart?',
      'This removes only the cart you are reviewing now. If it changed elsewhere, Craves will stop instead of deleting newer items.',
      [
        {text: 'Keep cart', style: 'cancel'},
        {
          text: 'Clear cart',
          style: 'destructive',
          onPress: () => {
            setInteractionError(null);
            setDeletionPaused(false);
            setClearBusy(true);
            void dispatch(clearCart({expectedSnapshot}))
              .then(outcome => {
                if (outcome.status !== 'FAILED') return;
                setInteractionError(
                  isDefinitiveCartRejection(outcome.error)
                    ? outcome.error.message
                    : 'We couldn’t confirm that your cart was cleared. Refresh the cart before trying again.',
                );
              })
              .finally(() => setClearBusy(false));
          },
        },
      ],
    );
  }, [cartSnapshot, checkoutBusy, clearBusy, dispatch, paymentRecoveryActive]);

  /** pay=false prepares the final bill (Proceed); pay=true opens Razorpay for the bill on screen. */
  const handleCheckout = useCallback(async (pay: boolean) => {
    const addressId = header.selectedLocation?.addressId;
    if ((!pay && !model) || !addressId || checkoutInFlightRef.current) return;
    checkoutInFlightRef.current = true;
    setInteractionError(null);
    setDeletionPaused(false);
    setCheckoutBusy(true);
    try {
      const interrupted = await reconcileInterruptedPayment(false);
      if (interrupted?.outcome === 'SUCCEEDED') return;
      if (interrupted?.outcome === 'RECONCILING') {
        setPaymentNotice(
          'Your previous payment is still being confirmed. Check payment status before paying again.',
        );
        return;
      }

      let recoveredPendingCheckout: CheckoutSession | null = null;
      if (interrupted?.outcome === 'PENDING') {
        const recoveredCheckoutStillMatches =
          recoveredCheckoutMatchesCurrentCart(interrupted.checkout, cartSnapshot, choices.extraPaise) &&
          interrupted.checkout.deliveryAddressId === addressId;

        if (recoveredCheckoutStillMatches) {
          recoveredPendingCheckout = interrupted.checkout;
        } else {
          await pendingPaymentAttemptStore.clear().catch(() => undefined);
          activeCheckoutRef.current = null;
          setCheckoutReview(null);
          setPaymentRecoveryActive(false);
          setPaymentNotice(
            'Your earlier unpaid payment was for a different cart or address, so this is a fresh bill.',
          );
        }
      }

      let checkout = recoveredPendingCheckout ?? activeCheckoutRef.current;
      if (
        checkout?.status === 'PAYMENT_PENDING' &&
        checkout.deliveryAddressId !== addressId
      ) {
        checkout = null;
        activeCheckoutRef.current = null;
        setCheckoutReview(null);
        setPaymentRecoveryActive(false);
        setPaymentNotice(
          'Delivery address changed, so Craves will prepare a fresh bill before payment.',
        );
      }

      const serviceable =
        checkout?.status === 'PAYMENT_PENDING' &&
        checkout.deliveryAddressId === addressId
          ? true
          : await verifyServiceability();
      if (!serviceable) {
        setInteractionError(
          `This address is outside the ${DELIVERY_RADIUS_KM} km delivery area for one or more kitchens. Choose another address.`,
        );
        return;
      }

      let preparedForReview = false;
      if (!checkout || checkout.status !== 'PAYMENT_PENDING') {
        if (!cartSnapshot) {
          setInteractionError('Refresh your cart before starting checkout.');
          return;
        }

        if (CART_PREFLIGHT_AVAILABLE) {
          const preflight = await cartPreflightApi.inspect();
          if (!cartPreflightMatchesSnapshot(preflight, cartSnapshot)) {
            await refreshCart();
            setInteractionError(
              'Your cart changed while you were reviewing it. Check the refreshed cart before checkout.',
            );
            return;
          }

          if (!preflight.readyForCurrentCheckoutValidation) {
            setInteractionError(
              'One or more cart items cannot be checked out right now. Review your cart before continuing.',
            );
            return;
          }
        }

        // Always refresh server-owned catalog pricing immediately before
        // checkout. If it changed, stop before creating a checkout/payment.
        const validatedCart = await cartApi.validate();
        const cartChanged = cartSnapshotsRequireQuoteRefresh(
          cartSnapshot,
          validatedCart,
        );
        dispatch(cartActions.snapshotAccepted(validatedCart));

        if (cartChanged) {
          setCheckoutReview(null);
          activeCheckoutRef.current = null;
          setInteractionError(
            'A price or cart detail changed. We refreshed the latest total—review it before continuing to payment.',
          );
          return;
        }

        const promotion = checkoutPromotion(coupon, payWith);
        const batchHolds = await batchHoldKeeper.take(validatedCart.lines);
        const intent = {
          cartId: validatedCart.cartId,
          cartClientRevision: cartClientRevision + 1,
          deliveryAddressId: addressId,
          expectedCart: buildCartSnapshotRequest(validatedCart),
          ...(promotion ? {promotion} : {}),
          ...(companyCharge ? {companyCharge} : {}),
          ...(choices.menuOptions ? {menuOptions: choices.menuOptions} : {}),
          ...(chefNote.note ? {chefNote: chefNote.note} : {}),
        };
        checkout = await checkoutSessionCoordinator
          .create(batchHolds.length ? {...intent, batchHolds} : intent)
          .catch(error => {
            // Kept portions are not used by orders yet: the dishes sell as they always did.
            if (!(error instanceof AppApiError) || error.code !== 'BATCH_HOLDS_NOT_ENABLED') throw error;
            batchHoldKeeper.stop();
            return checkoutSessionCoordinator.create(intent);
          });
        batchHoldKeeper.used();
        setCheckoutCouponLabel(coupon ? coupon.offer.code ?? coupon.offer.title : null);
        checkoutCouponRef.current = coupon && {coupon, payWith};
        activeCheckoutRef.current = checkout;
        setReviewCartModel(model);
        preparedForReview = true;
      }

      setCheckoutReview(checkout);
      // Razorpay only ever opens for a bill the customer has already seen on Checkout.
      if (!pay || preparedForReview) return;

      const onlyMethod = await checkoutApi.getPaymentMethod(checkout.checkoutId);
      const handoff = await paymentHandoffCoordinator.prepare(checkout);
      await pendingPaymentAttemptStore.save(handoff);
      setPaymentRecoveryActive(true);

      try {
        const proof = await razorpayGateway.open(handoff, {phone: authPhone}, onlyMethod);
        const recovery = await paymentRecoveryCoordinator.recover(handoff, {
          kind: 'RAZORPAY_SUCCESS',
          proof,
        });
        await clearPersistedPaymentIfTerminal(recovery);
        activeCheckoutRef.current =
          recovery.outcome === 'PENDING' ? recovery.checkout : null;
        const recoveryActive =
          recovery.outcome === 'PENDING' || recovery.outcome === 'RECONCILING';
        setPaymentRecoveryActive(recoveryActive);

        if (recovery.outcome === 'SUCCEEDED') {
          setPaymentNotice(null);
          setCheckoutReview(null);
          await refreshCart();
          if (!openOrderConfirmation(recovery.checkout)) {
            Alert.alert('Payment successful', 'Your payment was verified by Craves.');
          }
          return;
        }
        if (recovery.outcome === 'RECONCILING') {
          setPaymentNotice(
            'Your payment is being confirmed by Craves. Do not pay again. Check its status shortly.',
          );
          return;
        }
        if (recovery.outcome === 'PENDING') {
          setPaymentNotice(
            'Payment is still pending. Continue payment later to reuse this payment instead of creating a duplicate.',
          );
          return;
        }
        setPaymentNotice(null);
        setCheckoutReview(null);
        setInteractionError('Payment did not complete. You can safely try checkout again.');
      } catch (paymentError) {
        const recovery = await paymentRecoveryCoordinator
          .recover(handoff, {kind: 'PROVIDER_ERROR'})
          .catch(() => null);

        if (recovery) {
          await clearPersistedPaymentIfTerminal(recovery);
          activeCheckoutRef.current =
            recovery.outcome === 'PENDING' ? recovery.checkout : null;
          const recoveryActive =
            recovery.outcome === 'PENDING' || recovery.outcome === 'RECONCILING';
          setPaymentRecoveryActive(recoveryActive);
          if (recovery.outcome === 'SUCCEEDED') {
            setPaymentNotice(null);
            setCheckoutReview(null);
            await refreshCart();
            if (!openOrderConfirmation(recovery.checkout)) {
              Alert.alert('Payment successful', 'Your payment was verified by Craves.');
            }
            return;
          }
          if (
            recovery.verification.status === 'PAID' ||
            recovery.outcome === 'RECONCILING'
          ) {
            setPaymentNotice(
              'Craves has received the payment signal and is confirming your order. Check payment status before paying again.',
            );
            return;
          }
          if (recovery.outcome === 'PENDING') {
            setPaymentNotice(
              'Payment not completed. Tap Continue to Payment to try again.',
            );
            return;
          }
          setPaymentNotice(null);
          setCheckoutReview(null);
        } else {
          setPaymentRecoveryActive(true);
          setPaymentNotice(
            'The payment provider closed, but Craves could not verify the payment state. Check payment status before paying again.',
          );
          return;
        }
        throw paymentError;
      }
    } catch (error) {
      const refusal = error instanceof AppApiError && error.status && error.status < 500 ? error : null;
      // Refused for good: the kept portions go back. With no clear answer they stay, so trying again sends the same order.
      if (refusal) batchHoldKeeper.release();
      // A choice sold out or changed its price: show the menu as it is now.
      if (refusal?.code.startsWith('MENU_OPTIONS')) reloadChoices();
      const couponRefusal =
        error instanceof AppApiError ? checkoutCouponRefusal(error.code) : null;
      const companyRefusal = companyCharge ? officeMealRefusal(error) : null;
      if (isDeletionPaused(error)) {
        setDeletionPaused(true);
      } else if (couponRefusal) {
        // The checkout was rolled back with the cart kept; drop a refused coupon so the next try goes through.
        if (error instanceof AppApiError && !couponRefusalIsTemporary(error.code)) cartCoupons.remove();
        setInteractionError(couponRefusal);
      } else if (companyRefusal) {
        turnOfficeOff();
        setInteractionError(companyRefusal);
      } else if (refusal?.code === 'MENU_OPTIONS_NOT_ENABLED') {
        markCheckoutRefusesOptions();
        setInteractionError(`${refusal.message}. Your cart is kept without the choices. Check the total and try again.`);
      } else {
        setInteractionError(
          error instanceof Error ? error.message : 'Checkout could not be started.',
        );
      }
    } finally {
      checkoutInFlightRef.current = false;
      setCheckoutBusy(false);
    }
  }, [
    authPhone,
    cartClientRevision,
    cartCoupons,
    cartSnapshot,
    chefNote.note,
    choices.extraPaise,
    choices.menuOptions,
    companyCharge,
    coupon,
    dispatch,
    header.selectedLocation,
    model,
    openOrderConfirmation,
    payWith,
    reconcileInterruptedPayment,
    refreshCart,
    reloadChoices,
    turnOfficeOff,
    verifyServiceability,
  ]);

  const onCheckoutPage = Boolean(visibleCheckoutReview);

  /** Back from Checkout: drop the bill and put the dishes back (creating it emptied the server cart). */
  const leaveCheckout = useCallback(async (): Promise<boolean> => {
    if (checkoutInFlightRef.current) return false;
    if (paymentRecoveryActive) {
      // Drop a started payment only while the server still reports it unpaid.
      const recovery = await reconcileInterruptedPayment(false).catch(() => undefined);
      if (recovery === undefined || recovery?.outcome === 'RECONCILING' || recovery?.outcome === 'SUCCEEDED') {
        return false;
      }
      await pendingPaymentAttemptStore.clear().catch(() => undefined);
      setPaymentRecoveryActive(false);
    }
    const checkoutItems = reviewCartModel?.items ?? [];
    // This bill is dropped: take its booked time off the chef's list too.
    if (schedule.time && checkoutReview) bookTime(checkoutReview.checkoutId, null).catch(() => undefined);
    activeCheckoutRef.current = null;
    setCheckoutReview(null);
    setReviewCartModel(null);
    setPaymentNotice(null);
    setInteractionError(null);
    setDeletionPaused(false);
    if (checkoutItems.length === 0) return true;

    const refreshed = await dispatch(refreshCartSnapshot());
    const current = refreshed.status === 'APPLIED' ? refreshed.snapshot : cartSnapshot;
    let failed = false;
    for (const item of cartItemsToRestore(checkoutItems, current)) {
      const outcome = await dispatch(addCartItem(item));
      if (outcome.status === 'FAILED') failed = true;
    }
    if (failed) {
      setInteractionError('Some dishes could not be put back in your cart. Add them again from the kitchen.');
    }
    if (checkoutCouponRef.current) pickCoupon(checkoutCouponRef.current.coupon, checkoutCouponRef.current.payWith);
    checkoutCouponRef.current = null;
    if (checkoutReview?.companyShare) turnOfficeOff(HELD_NOTE);
    return true;
  }, [cartSnapshot, checkoutReview, dispatch, paymentRecoveryActive, pickCoupon, reconcileInterruptedPayment, reviewCartModel, schedule.time, turnOfficeOff]);

  // Hardware back and the header arrow return from Checkout to the cart instead of leaving.
  useEffect(
    () =>
      navigation.addListener('beforeRemove', event => {
        if (!onCheckoutPage) return;
        event.preventDefault();
        void leaveCheckout();
      }),
    [leaveCheckout, navigation, onCheckoutPage],
  );

  const openKitchen = useCallback(
    (kitchenId: string) => navigation.navigate('CustomerKitchenProfile', {kitchenId}),
    [navigation],
  );

  const visibleRefreshError =
    refreshError ??
    (snapshotStatus === 'ERROR'
      ? snapshotErrorCode === 'NETWORK_ERROR'
        ? 'You appear to be offline. This is your cart as we last saw it.'
        : 'We could not refresh your cart. This is your cart as we last saw it.'
      : null);

  const deliveryCard = (onChange: () => void) => (
    <DeliveryCard
      label={addressLabel(header.selectedLocation?.label)}
      address={header.selectedLocation?.displayName ?? null}
      serviceability={serviceability}
      estimatedMinutes={estimatedMinutes}
      onChange={onChange}
    />
  );

  const notices = (
    <>
      {visibleRefreshError && !onCheckoutPage ? (
        <RecoverableErrorBanner message={visibleRefreshError} onRetry={refreshCart} />
      ) : null}
      {paymentNotice ? (
        <PaymentNotice
          message={paymentNotice}
          onCheckStatus={paymentRecoveryActive ? handlePaymentStatusCheck : undefined}
        />
      ) : null}
      {deletionPaused ? <DeletionPausedNotice kind="orders" onKept={() => setDeletionPaused(false)} /> : null}
      {interactionError ? <RecoverableErrorBanner message={interactionError} /> : null}
      {choices.problem && !onCheckoutPage ? (
        <RecoverableErrorBanner message={choices.problem} onRetry={choices.failed ? choices.reload : undefined} />
      ) : null}
    </>
  );

  const renderItem = ({item}: {item: CartScreenItem}) => (
    <CartLineRow
      item={item}
      choice={choices.lines.get(item.menuItemId)}
      onEditChoices={line => navigation.navigate('CustomerDishDetail', {menuItemId: line.menuItemId})}
      discovery={discoveryByMenuItem[item.menuItemId]}
      pending={isCartLineInteractionDisabled({
        checkoutBusy,
        lineMutationPending: mutations[`line:${item.lineId}`]?.status === 'PENDING',
        paymentRecoveryActive,
      })}
      onDecrease={line => updateQuantity(line, line.quantity - 1)}
      onIncrease={line => updateQuantity(line, line.quantity + 1)}
    />
  );

  const cartPage = (() => {
    if (!model && (snapshotStatus === 'UNINITIALIZED' || snapshotStatus === 'LOADING')) {
      return (
        <View style={styles.loadingState}>
          <ActivityIndicator color={colors.flameRed} size="large" />
          <Text>Loading your cart…</Text>
        </View>
      );
    }
    if (!model) {
      return (
        <TerminalState
          illustration="loadError"
          title="Cart could not be loaded"
          description={visibleRefreshError ?? 'Refresh to load your current cart.'}
          actionLabel="Try again"
          onAction={refreshCart}
        />
      );
    }
    return (
      <SectionList<CartScreenItem, CartKitchenSectionModel>
        ref={cartListRef}
        sections={sections}
        keyExtractor={item => item.lineId}
        keyboardShouldPersistTaps="handled"
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={<View style={styles.noticeStack}>{notices}</View>}
        renderSectionHeader={({section}) => (
          <KitchenHeader section={section} onOpen={() => openKitchen(section.kitchenId)} />
        )}
        renderItem={renderItem}
        renderSectionFooter={({section}) => (
          <KitchenFooter onAddMore={() => openKitchen(section.kitchenId)} />
        )}
        ListFooterComponent={
          model.items.length > 0 ? (
            <View style={styles.footerStack}>
              {deliveryCard(() => {
                if (checkoutInFlightRef.current) return;
                setLocationSelectorVisible(true);
              })}
              {chefNote.available ? <ChefNoteCard note={chefNote.note} onChange={chefNote.setNote} /> : null}
              {choices.menuOptions ? (
                <View style={[styles.card, styles.payCard]} testID="cart-choices-no-coupon">
                  <Icon name="info" size={iconSize.md} color={colors.textSecondary} surface={false} />
                  <Text style={styles.estimateText}>
                    Coupons, referral discounts and office meals can’t be used with dish choices.
                    {cartCoupons.applied ? ' Take the choices off to use your coupon.' : ''}
                  </Text>
                </View>
              ) : cartCoupons.coupons ? (
                <CouponCard
                  applied={coupon}
                  workingCount={groupCoupons(cartCoupons.coupons).best.length}
                  dropped={cartCoupons.dropped ? droppedText(cartCoupons.dropped) : null}
                  onOpen={() => setCouponsOpen(true)}
                  payWith={payWith}
                  onPayWith={cartCoupons.choosePayWith}
                />
              ) : null}
              <OfficeMealCard
                office={office}
                note={companyCharge && cartCoupons.applied
                  ? `${cartCoupons.applied.offer.code ?? cartCoupons.applied.offer.title} is off: ${ONE_OF_TWO}`
                  : office.note}
              />
            </View>
          ) : null
        }
        ListFooterComponentStyle={styles.listFooter}
        ListEmptyComponent={
          <CustomerEmptyState
            model={customerEmptyStateAdapters.emptyCart()}
            onAction={actionId => {
              if (actionId === 'BROWSE_MEALS') exploreHomeChefs();
              else if (actionId === 'VIEW_MEAL_PLANS') openMealPlans();
            }}
            testID="customer-cart-empty"
          />
        }
        refreshControl={
          <RefreshControl
            refreshing={snapshotStatus === 'LOADING'}
            onRefresh={refreshCart}
            tintColor={colors.flameRed}
          />
        }
        onScroll={bottomNavScroll.onScroll}
        scrollEventThrottle={bottomNavScroll.scrollEventThrottle}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.listContent, !model.items.length && styles.emptyContent]}
      />
    );
  })();

  const checkoutPage = visibleCheckoutReview ? (
    <ScrollView
      ref={checkoutPageRef}
      contentContainerStyle={[styles.listContent, styles.checkoutContent]}
      showsVerticalScrollIndicator={false}>
      {notices}
      {deliveryCard(() => {
        void leaveCheckout().then(left => left && setLocationSelectorVisible(true));
      })}
      <ScheduleCard disabled={checkoutBusy || paymentRecoveryActive} schedule={schedule} />
      {reviewCartModel?.items.length ? (
        <OrderSummary choices={choices.lines} items={reviewCartModel.items} onEdit={() => {
          void leaveCheckout();
        }} />
      ) : null}
      {visibleCheckoutReview.promotionDiscount ? (
        <CouponCard
          applied={null}
          workingCount={0}
          readOnly
          summary={{
            label: checkoutCouponLabel ?? 'Coupon',
            saving: formatCartMoney(visibleCheckoutReview.promotionDiscount),
          }}
        />
      ) : null}
      <Text style={styles.sectionLabel}>BILL DETAILS</Text>
      <CheckoutBill checkout={visibleCheckoutReview} couponLabel={checkoutCouponLabel} companyName={office.companyName} />
      <View style={[styles.card, styles.payCard]}>
        <View style={[styles.iconTile, styles.payTile]}>
          <Icon name="shield" size={iconSize.md} color={colors.successText} surface={false} />
        </View>
        <View style={styles.deliveryCopy}>
          <Text style={styles.payTitle}>Pay securely with Razorpay</Text>
          <Text style={styles.deliveryLabel}>
            {visibleCheckoutReview.paymentMethod
              ? `${PAY_LABELS[visibleCheckoutReview.paymentMethod]} only, for your coupon`
              : 'UPI, cards, net banking and wallets'}
          </Text>
        </View>
      </View>
      <Text style={styles.finePrint}>
        The kitchen gets your order as soon as the payment is confirmed.
      </Text>
    </ScrollView>
  ) : null;

  const reviewSections = groupCartItemsByKitchen(reviewCartModel?.items ?? []);
  const subtitle = onCheckoutPage
    ? reviewSections.map(section => section.kitchenName).join(', ') || 'Review your bill'
    : `${itemCount} ${itemCount === 1 ? 'item' : 'items'} · ${sections.length} ${
        sections.length === 1 ? 'kitchen' : 'kitchens'
      }`;
  const showBar = onCheckoutPage || Boolean(model && model.items.length > 0);
  const checkoutEnabled = onCheckoutPage
    ? Boolean(header.selectedLocation?.addressId && !checkoutBusy && !schedule.busy)
    : Boolean(
        model?.items.length &&
          header.selectedLocation?.addressId &&
          serviceability === 'SERVICEABLE' &&
          !checkoutBusy &&
          !choices.problem &&
          !choices.checking &&
          (choices.menuOptions || !cartCoupons.waiting) &&
          !Object.values(mutations).some(entry => entry.status === 'PENDING'),
      );
  const foodSubtotal = model?.billSummary.foodSubtotal.amount;

  return (
    <ScreenShell edges={['top']} testID="customer-cart">
      <View style={styles.topBar}>
        <Pressable
          accessibilityLabel={onCheckoutPage ? 'Back to cart' : 'Go back'}
          accessibilityRole="button"
          onPress={() => {
            if (onCheckoutPage) void leaveCheckout();
            else navigation.goBack();
          }}
          style={styles.backButton}>
          <Icon name="arrow-left" size={iconSize.md} color={colors.espressoBrown} surface={false} />
        </Pressable>
        <View style={styles.titleCopy}>
          <Text style={styles.title}>{onCheckoutPage ? 'Checkout' : 'Your cart'}</Text>
          {onCheckoutPage || itemCount > 0 ? (
            <Text numberOfLines={1} style={styles.subtitle}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {!onCheckoutPage && cartSnapshot?.lines.length ? (
          <Pressable
            accessibilityLabel="Clear cart"
            accessibilityRole="button"
            accessibilityState={{disabled: clearBusy || checkoutBusy}}
            disabled={clearBusy || checkoutBusy}
            onPress={requestClearCart}
            style={styles.clearButton}>
            <Icon name="trash" size={iconSize.sm} color={colors.textSecondary} surface={false} />
            <Text style={styles.clearText}>{clearBusy ? 'Clearing…' : 'Clear'}</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.content}>{onCheckoutPage ? checkoutPage : cartPage}</View>

      {showBar ? (
        <View style={[styles.checkoutBar, {paddingBottom: Math.max(insets.bottom, spacing.sm)}]}>
          <View style={styles.barCopy}>
            <Text style={styles.barLabel}>{onCheckoutPage ? 'To pay' : 'Item total'}</Text>
            <Text style={styles.barTotal}>
              {onCheckoutPage && visibleCheckoutReview
                ? formatCartMoney(checkoutPayableTotal(visibleCheckoutReview))
                : foodSubtotal
                  ? formatCartMoney(withExtra(foodSubtotal, choices.extraPaise))
                  : '—'}
            </Text>
            {onCheckoutPage ? null : <Text style={styles.barHint}>+ fees at checkout</Text>}
          </View>
          <Button
            label={
              onCheckoutPage
                ? checkoutBusy ? 'Please wait…' : 'Continue to Payment'
                : checkoutBusy ? 'Preparing bill…' : 'Proceed to Checkout'
            }
            loading={checkoutBusy}
            disabled={!checkoutEnabled}
            onPress={() => handleCheckout(onCheckoutPage)}
            style={styles.checkoutButton}
          />
        </View>
      ) : null}

      <CustomerLocationSelector
        visible={locationSelectorVisible}
        onClose={() => setLocationSelectorVisible(false)}
      />
      <CouponsScreen
        visible={couponsOpen}
        coupons={cartCoupons.coupons}
        applied={coupon}
        onClose={() => setCouponsOpen(false)}
        onPick={picked => {
          if (companyCharge) turnOfficeOff(`Office meal is off: ${ONE_OF_TWO}`);
          pickCoupon(picked);
          setCouponsOpen(false);
          setJustApplied(picked);
        }}
        onRemove={() => {
          cartCoupons.remove();
          setCouponsOpen(false);
        }}
        tryCode={cartCoupons.tryCode}
      />
      <CouponAppliedDialog coupon={justApplied} onDone={() => setJustApplied(null)} />
    </ScreenShell>
  );
}

const cardBorder = {borderWidth: 1, borderColor: colors.border} as const;

const styles = StyleSheet.create({
  content: {flex: 1, backgroundColor: colors.white},
  listContent: {flexGrow: 1, paddingTop: spacing.sm, paddingBottom: spacing.xxxl},
  emptyContent: {paddingBottom: 150},
  checkoutContent: {paddingHorizontal: spacing.md, gap: spacing.sm},
  loadingState: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm},
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backButton: {
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleCopy: {flex: 1, minWidth: 0},
  title: {color: colors.espressoBrown, fontSize: 21, fontWeight: fontWeight.extrabold},
  subtitle: {color: colors.textSecondary, fontSize: typography.small, marginTop: 1},
  clearButton: {
    minHeight: touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.xs,
  },
  clearText: {color: colors.textSecondary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  noticeStack: {gap: spacing.sm, paddingHorizontal: spacing.md, marginBottom: spacing.sm},
  listFooter: {paddingHorizontal: spacing.md, paddingTop: spacing.sm},
  footerStack: {gap: spacing.sm},
  card: {...cardBorder, backgroundColor: colors.white, borderRadius: radius.lg, padding: spacing.md},
  kitchenHeader: {
    ...cardBorder,
    marginHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    paddingBottom: spacing.sm,
    backgroundColor: colors.white,
    borderBottomWidth: 0,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
  },
  kitchenAvatar: {
    width: 42,
    height: 42,
    borderRadius: radius.pill,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cream,
  },
  kitchenInitials: {color: colors.flameRed, fontSize: 15, fontWeight: fontWeight.extrabold},
  kitchenCopy: {flex: 1, minWidth: 0},
  kitchenName: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  kitchenCount: {color: colors.textSecondary, fontSize: typography.small},
  kitchenFooter: {
    ...cardBorder,
    marginHorizontal: spacing.md,
    minHeight: touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.white,
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
    marginBottom: spacing.sm,
  },
  addMoreText: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.bold},
  lineRow: {
    marginHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.white,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  lineImage: {width: 68, height: 68, borderRadius: radius.md, backgroundColor: colors.muted},
  lineMediaFallback: {
    width: 68,
    height: 68,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cream,
  },
  lineMediaInitial: {color: colors.flameRed, fontSize: typography.heading, fontWeight: fontWeight.extrabold},
  lineBody: {flex: 1, minWidth: 0},
  lineName: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.semibold},
  lineMetaRow: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 4},
  lineMeta: {color: colors.textSecondary, fontSize: typography.tiny},
  lineChoices: {color: colors.textSecondary, fontSize: typography.small, marginTop: 4},
  lineChoicesLink: {alignSelf: 'flex-start', minHeight: 28, justifyContent: 'center'},
  linePrice: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold, marginTop: 4},
  quantityControl: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.4,
    borderColor: colors.flameRed,
    borderRadius: radius.sm,
    backgroundColor: colors.white,
  },
  quantityButton: {width: 36, height: touchTarget.minimum, alignItems: 'center', justifyContent: 'center'},
  quantityButtonPressed: {backgroundColor: colors.surfaceMuted},
  quantitySymbol: {color: colors.flameRedAccessible, fontSize: 20, fontWeight: fontWeight.semibold},
  quantityValue: {
    minWidth: 18,
    textAlign: 'center',
    color: colors.espressoBrown,
    fontSize: typography.body,
    fontWeight: fontWeight.bold,
  },
  controlDisabled: {opacity: 0.45},
  deliveryRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deliveryCopy: {flex: 1, minWidth: 0},
  deliveryLabel: {color: colors.textSecondary, fontSize: typography.small},
  deliveryAddress: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  changeButton: {minHeight: touchTarget.minimum, justifyContent: 'center', paddingLeft: spacing.xs},
  changeText: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.bold},
  estimateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    borderStyle: 'dashed',
  },
  estimateText: {flex: 1, color: colors.textSecondary, fontSize: typography.small},
  unserviceableText: {color: colors.error},
  orderCard: {paddingVertical: spacing.xs},
  orderHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: touchTarget.minimum,
  },
  cardTitle: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  orderRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs},
  rowDivider: {borderTopWidth: 1, borderTopColor: colors.border},
  orderQuantity: {
    minWidth: 30,
    height: 24,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.muted,
  },
  orderQuantityText: {color: colors.espressoBrown, fontSize: typography.tiny, fontWeight: fontWeight.bold},
  orderName: {color: colors.espressoBrown, fontSize: typography.small},
  orderPrice: {color: colors.espressoBrown, fontSize: typography.small, fontWeight: fontWeight.semibold},
  sectionLabel: {
    color: colors.textSecondary,
    fontSize: typography.tiny,
    fontWeight: fontWeight.bold,
    letterSpacing: 0.6,
    marginTop: spacing.xs,
    marginLeft: 2,
  },
  billCard: {paddingVertical: spacing.sm},
  billRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6},
  billLabel: {color: colors.textSecondary, fontSize: typography.body},
  billValue: {color: colors.espressoBrown, fontSize: typography.body},
  billFree: {color: colors.successText, fontWeight: fontWeight.bold},
  totalRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  totalLabel: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.extrabold},
  totalValue: {color: colors.espressoBrown, fontSize: 22, fontWeight: fontWeight.extrabold},
  payCard: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  payTile: {backgroundColor: colors.successSoft},
  payTitle: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  finePrint: {
    color: colors.textSecondary,
    fontSize: typography.tiny,
    textAlign: 'center',
    paddingHorizontal: spacing.sm,
  },
  paymentNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#F3D9A6',
    backgroundColor: colors.warningSoft,
  },
  paymentNoticeCopy: {flex: 1, gap: 4},
  paymentNoticeText: {color: colors.espressoBrown, fontSize: typography.small},
  paymentNoticeAction: {color: colors.warningText, fontSize: typography.small, fontWeight: fontWeight.bold},
  checkoutBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    shadowColor: colors.espressoBrown,
    shadowOpacity: 0.06,
    shadowRadius: 18,
    shadowOffset: {width: 0, height: -8},
    elevation: 8,
  },
  barCopy: {minWidth: 96},
  barLabel: {color: colors.textSecondary, fontSize: typography.tiny},
  barTotal: {color: colors.espressoBrown, fontSize: 21, fontWeight: fontWeight.extrabold},
  barHint: {color: colors.textSecondary, fontSize: typography.tiny},
  checkoutButton: {flex: 1},
});
