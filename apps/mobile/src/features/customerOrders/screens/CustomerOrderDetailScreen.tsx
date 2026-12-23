import React, {useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {
  useIsFocused,
  useNavigation,
  useRoute,
  type NavigationProp,
  type RouteProp,
} from '@react-navigation/native';
import type {
  CustomerOrdersStackParamList,
  CustomerTabParamList,
} from '../../../app/navigation/types';
import {useAppSelector} from '../../../app/store/hooks';
import {useAdvancedFeature} from '../../../core/advanced/advancedFeatures';
import {toAppApiError} from '../../../core/http/apiError';
import {colors, radius, spacing, iconSize} from '../../../design/tokens';
import {iosType, iosWeight} from '../../../design/iosType';
import {Icon, type IconName} from '../../../shared/components/Icon';
import {
  OfflineNotice,
  RecoverableErrorBanner,
  TerminalState,
} from '../../../shared/components/LifecycleStates';
import {ScreenShell} from '../../../shared/components/ScreenShell';
import {checkoutApi} from '../../checkout/api/checkoutApi';
import {CustomerChefAvatar} from '../../customerShell/components/CustomerChefAvatar';
import {paymentHandoffCoordinator} from '../../payment/domain/paymentHandoffCoordinator';
import {
  clearPersistedPaymentIfTerminal,
  recoverPersistedPaymentAttempt,
} from '../../payment/domain/persistedPaymentRecovery';
import {paymentRecoveryCoordinator} from '../../payment/domain/paymentRecoveryCoordinator';
import type {RazorpayVerificationProof} from '../../payment/domain/paymentTypes';
import {razorpayGateway} from '../../payment/gateway/razorpayGateway';
import {pendingPaymentAttemptStore} from '../../payment/storage/pendingPaymentAttemptStore';
import {BookedTimeCard} from '../../scheduledOrders/components/ScheduleCard';
import {CUSTOMER_REVIEWS_AVAILABLE} from '../../reviews/api/customerReviewsApi';
import {CustomerOrderMenuItemImage} from '../components/CustomerOrderMenuItemImage';
import {AcceptanceCountdownRow} from '../components/AcceptanceCountdownRow';
import {OrderMap} from '../components/OrderMap';
import {TimedOutPanel} from '../components/TimedOutPanel';
import {decodePolyline} from '../presentation/orderRoute';
import {askForPushNotices} from '../../notifications/push/pushNotices';
import {getProductionCustomerOrderMutationDecision} from '../domain/customerOrderActionEligibility';
import type {CustomerOrder, CustomerOrderMoney} from '../domain/customerOrderTypes';
import {
  getCustomerOrderJourney,
  KITCHEN_STEPS,
  type CustomerOrderJourney,
} from '../presentation/customerOrderJourney';
import {
  CUSTOMER_ACCEPTANCE_POLL_INTERVAL_MS,
  CUSTOMER_DELIVERY_POLL_INTERVAL_MS,
} from '../presentation/customerOrderTrackingPresentation';
import {
  formatCustomerOrderCreatedAt,
  formatCustomerOrderMoney,
  getCustomerOrderDisplayReference,
} from '../presentation/customerOrdersPresentation';
import {useCustomerOrderKitchenPresentationQuery} from '../query/customerOrderCatalogQueries';
import {
  useCustomerOrderDetailQuery,
  useCustomerOrderTrackingQuery,
} from '../query/customerOrdersQueries';
import {emailOrderReceipt, fetchOrderReceiptPdf, shareOrderReceipt} from '../api/customerOrderReceiptApi';
import {OrderChangesCard} from '../../orderChanges/OrderChanges';
import {changeFailureText, orderChangesApi} from '../../orderChanges/orderChangesApi';
import {useOrderAftercare} from '../../orderChanges/useOrderChanges';
import {OrderProblemCard} from '../../orderProblems/OrderProblems';
import {PartnerOffersCard} from '../../partnerOffers/PartnerOffersCard';
import {menuCategoryLabel} from '../../../shared/catalog/menuCategories';
import {withinPollGrace, type AcceptanceCountdown} from '../../../shared/chefAcceptance/chefAcceptance';
import {appSounds} from '../../../shared/sound/appSounds';

type DetailRoute = RouteProp<CustomerOrdersStackParamList, 'CustomerOrderDetail'>;
type DetailNavigation = NavigationProp<CustomerOrdersStackParamList, 'CustomerOrderDetail'>;

const STEP_ICONS = ['clock-outline', 'chef-hat', 'shopping-outline'] as const;

/** Orders that can still change while the screen is open. */
const LIVE_STATUSES: ReadonlySet<CustomerOrder['status']> = new Set([
  'PAID',
  'CHEF_ACCEPTANCE_PENDING',
  'CHEF_ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
]);

/** Before pickup the chef can still be reached and the order can still be cancelled. */
const IN_KITCHEN_STATUSES: ReadonlySet<CustomerOrder['status']> = new Set([
  'PAID',
  'CHEF_ACCEPTANCE_PENDING',
  'CHEF_ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
]);

function AmountRow({label, money, freeWhenZero = false}: {label: string; money: CustomerOrderMoney; freeWhenZero?: boolean}) {
  return (
    <View style={styles.amountRow}>
      <Text style={[iosType.subheadline, styles.secondaryText]}>{label}</Text>
      <Text style={[iosType.subheadline, styles.primaryText]}>
        {freeWhenZero && Number(money.amount) === 0 ? 'Free' : formatCustomerOrderMoney(money)}
      </Text>
    </View>
  );
}

function DetailSkeleton() {
  return (
    <View
      accessibilityLabel="Loading order details"
      accessibilityRole="progressbar"
      style={styles.skeletonWrap}>
      <View style={styles.skeletonHeader} />
      <View style={styles.skeletonMap} />
      <View style={styles.skeletonCard} />
    </View>
  );
}

function paymentStatusForOrder(order: CustomerOrder): {label: string; color: string} {
  switch (order.status) {
    case 'PAYMENT_PENDING':
      return {label: 'Payment pending', color: colors.warning};
    case 'REFUND_PENDING':
      return {label: 'Refund pending', color: colors.warning};
    case 'REFUNDED':
      return {label: 'Refunded', color: colors.success};
    case 'REFUND_FAILED':
      return {label: 'Refund issue', color: colors.error};
    case 'PAID':
    case 'CHEF_ACCEPTANCE_PENDING':
    case 'CHEF_ACCEPTED':
    case 'PREPARING':
    case 'READY_FOR_PICKUP':
    case 'OUT_FOR_DELIVERY':
    case 'DELIVERED':
      return {label: 'Paid', color: colors.success};
    default:
      return {label: 'Order cancelled', color: colors.textSecondary};
  }
}

/** The three kitchen steps, laid over the blurred map. */
function KitchenSteps({step, countdown}: {step: -1 | 0 | 1 | 2; countdown?: AcceptanceCountdown | null}) {
  const pillText = !countdown
    ? 'Live map opens once your order is picked up'
    : countdown.phase === 'LAST_CHANCE'
      ? 'No answer: the order is cancelled and fully refunded.'
      : 'No answer in time? You get a full refund.';
  return (
    <View style={styles.stepsOverlay}>
      <View
        accessible
        accessibilityLabel={`Order progress: ${
          step === -1 ? 'not started' : `${KITCHEN_STEPS[step]}, step ${step + 1} of 3`
        }`}
        style={styles.stepsPanel}>
        <View style={styles.stepsRow}>
        {KITCHEN_STEPS.map((label, index) => {
          const done = index < step;
          const current = index === step;
          return (
            <View key={label} style={styles.stepColumn}>
              {index > 0 ? (
                <View style={[styles.stepLine, styles.stepLineLeft, step >= index && styles.stepLineDone]} />
              ) : null}
              {index < KITCHEN_STEPS.length - 1 ? (
                <View style={[styles.stepLine, styles.stepLineRight, step > index && styles.stepLineDone]} />
              ) : null}
              <View
                style={[
                  styles.stepCircle,
                  (done || current) && styles.stepCircleActive,
                  current && styles.stepCircleCurrent,
                ]}>
                <MaterialDesignIcons
                  name={done ? 'check' : STEP_ICONS[index]}
                  size={iconSize.xs}
                  color={done || current ? colors.white : colors.textSecondary}
                />
              </View>
              <Text
                numberOfLines={2}
                style={[
                  iosType.footnote,
                  styles.stepLabel,
                  done || current ? [iosWeight.semibold, styles.primaryText] : styles.secondaryText,
                ]}>
                {label}
              </Text>
            </View>
          );
        })}
        </View>
        {countdown ? <AcceptanceCountdownRow countdown={countdown} /> : null}
      </View>
      <View style={styles.lockedNote}>
        <MaterialDesignIcons name="map-marker-path" size={iconSize.xs} color={colors.textPrimary} />
        <Text style={[iosType.caption1, iosWeight.semibold, styles.primaryText]}>
          {pillText}
        </Text>
      </View>
    </View>
  );
}

function ActionRow({
  icon,
  label,
  onPress,
  destructive = false,
  last = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  destructive?: boolean;
  last?: boolean;
}) {
  const tint = destructive ? colors.flameRedAccessible : colors.textPrimary;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({pressed}) => [styles.actionRow, pressed && styles.rowPressed]}>
      <Icon name={icon} size={iconSize.sm} color={tint} surface={false} />
      <View style={[styles.actionRowBody, !last && styles.hairlineBottom]}>
        <Text style={[iosType.body, {color: tint}]}>{label}</Text>
        <Icon name="chevron-right" size={iconSize.sm} color={colors.borderStrong} surface={false} />
      </View>
    </Pressable>
  );
}

export function CustomerOrderDetailScreen() {
  const navigation = useNavigation<DetailNavigation>();
  const route = useRoute<DetailRoute>();
  const focused = useIsFocused();
  const detail = useCustomerOrderDetailQuery(route.params.orderId);
  const order = detail.data;
  // Ready for pickup asks too: the pickup can be reported before the order status moves.
  const afterKitchen = order?.status === 'OUT_FOR_DELIVERY' || order?.status === 'READY_FOR_PICKUP';
  const tracking = useCustomerOrderTrackingQuery(route.params.orderId, afterKitchen);
  const kitchen = useCustomerOrderKitchenPresentationQuery(order?.kitchenId ?? '');
  const authPhone = useAppSelector(state => state.auth.identity?.phoneNumber ?? null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [receiptBusy, setReceiptBusy] = useState<'download' | 'email' | null>(null);
  const [receiptEmailed, setReceiptEmailed] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const queryError = detail.error ? toAppApiError(detail.error) : null;
  const offline = queryError?.code === 'NETWORK_ERROR';
  const live = order ? LIVE_STATUSES.has(order.status) : false;
  const refetchDetail = detail.refetch;
  const {aftercare, refetch: refetchAftercare} = useOrderAftercare(route.params.orderId, live);
  const partnerOffersOn = useAdvancedFeature('partner-offers');
  const refetchTracking = tracking.refetch;
  const [, setTick] = useState(0); // re-renders each second so the journey reads a fresh clock
  const journey: CustomerOrderJourney | null = order
    ? getCustomerOrderJourney(order, tracking.data?.status ?? null, Date.now())
    : null;
  const counting = journey?.kind === 'KITCHEN' && journey.countdown !== null;
  // Fast polling only while a last chance can still end the wait, and never for long past the deadline.
  const pollFast =
    counting && !!order?.chefAcceptance?.lastChanceAt && withinPollGrace(order.chefAcceptance, Date.now());

  const orderStatus = order?.status;
  const deliveryStatus = tracking.data?.status;
  useEffect(() => {
    if (orderStatus) void appSounds.orderStatusSeen(`order:${route.params.orderId}`, orderStatus);
    if (deliveryStatus) void appSounds.orderStatusSeen(`delivery:${route.params.orderId}`, deliveryStatus);
  }, [deliveryStatus, orderStatus, route.params.orderId]);

  // An order on its way is the moment news on the phone is worth asking for.
  useEffect(() => {
    if (live) void askForPushNotices();
  }, [live]);

  // The steps and the map follow the order while it is on screen, like the tracking screen.
  useEffect(() => {
    if (!focused || !live) return undefined;
    const intervalId = setInterval(() => {
      void refetchDetail();
      if (afterKitchen) void refetchTracking();
    }, pollFast ? CUSTOMER_ACCEPTANCE_POLL_INTERVAL_MS : CUSTOMER_DELIVERY_POLL_INTERVAL_MS);
    return () => clearInterval(intervalId);
  }, [pollFast, afterKitchen, focused, live, refetchDetail, refetchTracking]);

  // One tick a second, only while a countdown is on screen and the screen is focused.
  useEffect(() => {
    if (!counting || !focused) return undefined;
    const tickId = setInterval(() => setTick(tick => tick + 1), 1000);
    return () => clearInterval(tickId);
  }, [counting, focused]);

  const encodedRoute = tracking.data?.routePath;
  const routePath = useMemo(() => (encodedRoute ? decodePolyline(encodedRoute) : null), [encodedRoute]);

  if (detail.invalidOrderId) {
    return (
      <ScreenShell keyboardAvoiding={false} testID="customer-order-detail-invalid">
        <TerminalState
          title="Order link unavailable"
          description="This order link is invalid."
          actionLabel="Go back"
          onAction={() => navigation.goBack()}
        />
      </ScreenShell>
    );
  }

  if (detail.sessionRequired) {
    return (
      <ScreenShell keyboardAvoiding={false} testID="customer-order-detail-session-required">
        <TerminalState
          title="Sign in required"
          description="Your customer session is required to view this order."
          actionLabel="Go back"
          onAction={() => navigation.goBack()}
        />
      </ScreenShell>
    );
  }

  if (detail.isPending && !order) {
    return (
      <ScreenShell keyboardAvoiding={false} testID="customer-order-detail-loading">
        <DetailSkeleton />
      </ScreenShell>
    );
  }

  if (!order || !journey) {
    const unavailable = queryError?.status === 404;
    const forbidden = queryError?.status === 403;
    return (
      <ScreenShell keyboardAvoiding={false} testID="customer-order-detail-error">
        <TerminalState
          illustration={offline ? 'offline' : 'loadError'}
          title={
            offline
              ? 'You appear to be offline'
              : unavailable
                ? 'Order unavailable'
                : forbidden
                  ? 'Customer access required'
                  : 'Order details could not be loaded'
          }
          description={
            unavailable
              ? 'This order may no longer exist or is not available to this signed-in customer.'
              : forbidden
                ? 'This signed-in account cannot access customer order details.'
                : queryError?.message ?? 'Try again to load this order.'
          }
          actionLabel="Try again"
          onAction={() => detail.refetch()}
          secondaryActionLabel="Go back"
          onSecondaryAction={() => navigation.goBack()}
        />
      </ScreenShell>
    );
  }

  const paymentStatus = paymentStatusForOrder(order);
  const address = order.deliveryAddress;
  const home =
    address?.latitude != null && address.longitude != null
      ? {latitude: address.latitude, longitude: address.longitude}
      : null;
  const courier = tracking.data?.courierLocation ?? null;
  // The server sends the code only while a Craves rider is carrying the order.
  const deliveryCode = journey.kind === 'DELIVERY' && !journey.delivered ? tracking.data?.deliveryCode : null;
  const inKitchen = IN_KITCHEN_STATUSES.has(order.status);
  const addressLine = address
    ? [
        address.addressLine1,
        address.addressLine2,
        address.landmark,
        address.areaName,
        address.city,
        address.state,
        address.postalCode,
      ]
        .filter((value): value is string => Boolean(value))
        .join(', ')
    : 'Delivery address snapshot unavailable';

  const openHelp = () => {
    const tabs = navigation.getParent<NavigationProp<CustomerTabParamList>>();
    tabs?.navigate('Profile', {screen: 'CustomerSupportChat', params: {orderId: order.id}});
  };

  const findAnotherKitchen = () => {
    navigation.getParent<NavigationProp<CustomerTabParamList>>()?.navigate('Home');
  };

  const openTracking = () => {
    navigation.navigate('CustomerOrderTracking', {orderId: order.id});
  };

  const downloadReceipt = async () => {
    if (receiptBusy) return;
    setReceiptBusy('download');
    setReceiptError(null);
    try {
      const pdf = await fetchOrderReceiptPdf(order.id);
      await shareOrderReceipt(pdf, `craves-receipt-${getCustomerOrderDisplayReference(order.id)}.pdf`);
    } catch (error) {
      const apiError = toAppApiError(error);
      setReceiptError(apiError.code.startsWith('DOCUMENT_') ? apiError.message : "Couldn't make the receipt. Try again.");
    } finally {
      setReceiptBusy(null);
    }
  };

  const emailReceipt = async () => {
    if (receiptBusy) return;
    setReceiptBusy('email');
    setReceiptError(null);
    try {
      await emailOrderReceipt(order.id);
      setReceiptEmailed(true);
    } catch (error) {
      const apiError = toAppApiError(error);
      setReceiptError(
        apiError.code.startsWith('DOCUMENT_') && apiError.status === undefined ? apiError.message : "Couldn't send the email. Try again later.",
      );
    } finally {
      setReceiptBusy(null);
    }
  };

  const showContactChefUnavailable = () => {
    Alert.alert(
      'Contact chef unavailable',
      'Direct chef contact is not available for this order yet. Use Help for customer support.',
    );
  };

  const readOrderAgain = () => {
    void detail.refetch();
    void refetchAftercare();
  };

  const cancelOrder = () => {
    if (!aftercare?.canCancel) {
      const decision = getProductionCustomerOrderMutationDecision('CANCEL');
      Alert.alert(
        "This order can't be cancelled here",
        // No answer from the server yet: the old message, which points to Help.
        aftercare || decision.kind !== 'BLOCKED'
          ? 'The chef has already started on it. Tap Help and our team will see what they can do.'
          : decision.message,
      );
      return;
    }
    Alert.alert('Cancel this order?', `You get ${formatCustomerOrderMoney(order.grandTotal)} back, or what you paid if you used a coupon.`, [
      {text: 'Keep order', style: 'cancel'},
      {
        text: 'Cancel order',
        style: 'destructive',
        onPress: () => {
          orderChangesApi.cancel(order.id).then(
            readOrderAgain,
            failure => {
              readOrderAgain();
              Alert.alert('Order not cancelled', changeFailureText(failure, 'Check your connection and try again.'));
            },
          );
        },
      },
    ]);
  };

  const openReview = () => {
    navigation.navigate('CustomerOrderReview', {orderId: order.id});
  };

  const continuePendingPayment = async () => {
    if (paymentBusy || order.status !== 'PAYMENT_PENDING' || !order.checkoutId) return;
    setPaymentBusy(true);
    setPaymentError(null);
    try {
      const checkout = await checkoutApi.getSession(order.checkoutId);
      if (!checkout.orders.some(reference => reference.orderId === order.id)) {
        throw new Error('This order does not belong to the checkout returned by Craves.');
      }
      if (checkout.status !== 'PAYMENT_PENDING') {
        await detail.refetch();
        return;
      }

      const stored = await pendingPaymentAttemptStore.load();
      if (stored?.checkoutId === checkout.checkoutId) {
        const previous = await recoverPersistedPaymentAttempt();
        if (previous?.outcome === 'SUCCEEDED') {
          await detail.refetch();
          return;
        }
        if (previous?.outcome === 'RECONCILING') {
          setPaymentError('Craves is confirming this payment. Check its status before paying again.');
          return;
        }
      }

      const onlyMethod = await checkoutApi.getPaymentMethod(checkout.checkoutId);
      const handoff = await paymentHandoffCoordinator.prepare(checkout);
      await pendingPaymentAttemptStore.save(handoff);

      let proof: RazorpayVerificationProof | null = null;
      try {
        proof = await razorpayGateway.open(handoff, {phone: authPhone}, onlyMethod);
      } catch {
        // A closed gateway is not proof of failure; ask Craves for the order status.
      }
      const recovery = await paymentRecoveryCoordinator.recover(
        handoff,
        proof ? {kind: 'RAZORPAY_SUCCESS', proof} : {kind: 'PROVIDER_ERROR'},
      );

      await clearPersistedPaymentIfTerminal(recovery);
      await detail.refetch();
      if (recovery.outcome === 'RECONCILING') {
        setPaymentError('Craves is confirming this payment. Check its status before paying again.');
      } else if (recovery.outcome === 'PENDING') {
        setPaymentError('Payment is still pending. You can continue this payment later.');
      } else if (recovery.outcome === 'FAILED' || recovery.outcome === 'CANCELLED') {
        setPaymentError('Payment did not complete. This order remains unpaid.');
      }
    } catch (error) {
      setPaymentError(
        error instanceof Error
          ? error.message
          : 'Payment status could not be confirmed. Check it before trying again.',
      );
    } finally {
      setPaymentBusy(false);
    }
  };

  return (
    <ScreenShell
      backgroundColor={colors.white}
      edges={['top']}
      keyboardAvoiding={false}
      testID="customer-order-detail">
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back to orders"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => navigation.goBack()}
          style={({pressed}) => [styles.headerButton, pressed && styles.pressed]}>
          <Icon name="arrow-left" size={iconSize.md} color={colors.textPrimary} surface={false} />
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={[iosType.headline, styles.headerTitle]}>
          Order details
        </Text>
        <Pressable
          accessibilityLabel="Help"
          accessibilityRole="button"
          hitSlop={8}
          onPress={openHelp}
          style={({pressed}) => [styles.headerButton, styles.headerHelp, pressed && styles.pressed]}>
          <Text style={[iosType.body, styles.redText]}>Help</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        // A sheet opened from this page is its child: without this, a first tap in the sheet only closes the keyboard.
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            colors={[colors.flameRed]}
            onRefresh={() => {
              void detail.refetch();
              if (afterKitchen) void tracking.refetch();
            }}
            refreshing={detail.isRefetching}
            tintColor={colors.flameRed}
          />
        }
        showsVerticalScrollIndicator={false}>
        {queryError ? (
          offline ? (
            <OfflineNotice
              message="Showing the last verified order details. Pull to refresh when you are back online."
              onRetry={() => detail.refetch()}
            />
          ) : (
            <RecoverableErrorBanner
              message="The last verified order details are still visible, but the latest refresh failed."
              onRetry={() => detail.refetch()}
            />
          )
        ) : null}
        {paymentError ? (
          <RecoverableErrorBanner
            message={paymentError}
            onRetry={() => detail.refetch()}
            retryLabel="Refresh order"
          />
        ) : null}

        <View style={styles.statusBlock}>
          <View style={styles.statusTitleRow}>
            <Text
              accessibilityLiveRegion="polite"
              style={[
                iosType.title1,
                styles.statusTitle,
                journey.kind === 'CLOSED' && journey.tone === 'danger' && styles.redText,
              ]}>
              {journey.title}
            </Text>
            {detail.isFetching ? <ActivityIndicator color={colors.textSecondary} size="small" /> : null}
          </View>
          <Text style={[iosType.subheadline, styles.secondaryText]}>{journey.detail}</Text>
          {deliveryCode ? (
            <View style={styles.codeBlock}>
              <Text style={[iosType.headline, styles.primaryText]}>Delivery code {deliveryCode}</Text>
              <Text style={[iosType.footnote, styles.secondaryText]}>
                Share this code with your rider when your food arrives.
              </Text>
            </View>
          ) : null}
        </View>

        {journey.kind === 'CLOSED' ? (
          journey.timedOut ? (
            <TimedOutPanel
              status={order.status}
              total={formatCustomerOrderMoney(order.grandTotal)}
              onFindKitchen={findAnotherKitchen}
            />
          ) : null
        ) : (
          <Pressable
            accessibilityLabel={journey.kind === 'DELIVERY' ? 'Open the delivery map' : undefined}
            accessibilityRole={journey.kind === 'DELIVERY' ? 'button' : undefined}
            disabled={journey.kind !== 'DELIVERY'}
            onPress={openTracking}>
            <OrderMap
              accessibilityLabel={
                journey.kind === 'KITCHEN'
                  ? 'Map, hidden until your order is picked up'
                  : 'Delivery map'
              }
              blurred={journey.kind === 'KITCHEN'}
              courier={courier}
              routePath={routePath}
              home={home}
              // Keeps the pins above the chip in the corner.
              bottomInset={journey.kind === 'KITCHEN' ? 0 : spacing.xl}
              style={[styles.map, journey.kind === 'KITCHEN' ? styles.mapKitchen : styles.mapDelivery]}>
              {journey.kind === 'KITCHEN' ? (
                <KitchenSteps step={journey.step} countdown={journey.countdown} />
              ) : (
                <View pointerEvents="none" style={styles.mapChip}>
                  <View style={[styles.liveDot, journey.delivered && styles.liveDotDone]} />
                  <Text style={[iosType.subheadline, iosWeight.semibold, styles.primaryText]}>
                    {journey.delivered ? 'Delivery history' : 'Track live'}
                  </Text>
                  <Icon name="chevron-right" size={iconSize.sm} color={colors.textSecondary} surface={false} />
                </View>
              )}
            </OrderMap>
          </Pressable>
        )}
        {journey.kind !== 'CLOSED' && order.status !== 'DELIVERED' ? <BookedTimeCard checkoutId={order.checkoutId} /> : null}

        <View style={styles.card}>
          <View style={styles.kitchenRow}>
            <CustomerChefAvatar imageUrl={kitchen.data?.chefPhotoUrl} size={44} />
            <View style={styles.flexCopy}>
              <Text numberOfLines={1} style={[iosType.headline, styles.primaryText]}>
                {order.kitchenName}
              </Text>
              <Text numberOfLines={1} style={[iosType.footnote, styles.secondaryText]}>
                Order #{getCustomerOrderDisplayReference(order.id)} ·{' '}
                {formatCustomerOrderCreatedAt(order.createdAt)}
              </Text>
            </View>
          </View>

          <View style={styles.cardDivider} />

          {order.items.map(item => (
            <View key={item.id} style={styles.itemRow}>
              <CustomerOrderMenuItemImage menuItemId={item.menuItemId} size={52} />
              <View style={styles.flexCopy}>
                <Text numberOfLines={2} style={[iosType.subheadline, iosWeight.semibold, styles.primaryText]}>
                  {item.itemName}
                </Text>
                <Text numberOfLines={1} style={[iosType.footnote, styles.secondaryText]}>
                  {item.quantity} × {formatCustomerOrderMoney(item.unitPrice)}
                  {'  ·  '}
                  {menuCategoryLabel(item.category ?? '') || item.foodType || 'Home-cooked'}
                </Text>
                {item.choicesText ? (
                  <Text style={[iosType.footnote, styles.secondaryText]}>{item.choicesText}</Text>
                ) : null}
              </View>
              <Text style={[iosType.subheadline, styles.primaryText]}>
                {formatCustomerOrderMoney(item.lineTotal)}
              </Text>
            </View>
          ))}

          <View style={styles.cardDivider} />
          <AmountRow label="Item total" money={order.foodSubtotal} />
          <AmountRow label="Delivery fee" money={order.deliveryFee} />
          <AmountRow freeWhenZero label="Platform fee" money={order.platformFee} />
          <AmountRow label="Taxes" money={order.taxAmount} />
          <View style={styles.totalRow}>
            <Text style={[iosType.headline, styles.primaryText]}>Total</Text>
            <Text style={[iosType.title3, iosWeight.bold, styles.primaryText]}>
              {formatCustomerOrderMoney(order.grandTotal)}
            </Text>
          </View>
          {order.status === 'DELIVERED' ? (
            <>
              <Pressable
                accessibilityLabel="Download receipt as PDF"
                accessibilityRole="button"
                accessibilityState={{busy: receiptBusy === 'download', disabled: receiptBusy !== null}}
                disabled={receiptBusy !== null}
                onPress={() => {
                  void downloadReceipt();
                }}
                style={({pressed}) => [styles.receiptLink, pressed && styles.pressed]}>
                {receiptBusy === 'download' ? (
                  <ActivityIndicator color={colors.flameRed} size="small" />
                ) : (
                  <Icon name="download" size={iconSize.sm} color={colors.flameRedAccessible} surface={false} />
                )}
                <Text style={[iosType.subheadline, iosWeight.semibold, styles.redText]}>
                  {receiptBusy === 'download' ? 'Preparing your receipt…' : 'Download receipt (PDF)'}
                </Text>
              </Pressable>
              {receiptEmailed ? (
                <Text accessibilityLiveRegion="polite" style={[iosType.footnote, styles.secondaryText, styles.receiptError]}>
                  Receipt sent to your email.
                </Text>
              ) : (
                <Pressable
                  accessibilityLabel="Email the receipt"
                  accessibilityRole="button"
                  accessibilityState={{busy: receiptBusy === 'email', disabled: receiptBusy !== null}}
                  disabled={receiptBusy !== null}
                  onPress={() => {
                    void emailReceipt();
                  }}
                  style={({pressed}) => [styles.receiptLink, pressed && styles.pressed]}>
                  {receiptBusy === 'email' ? (
                    <ActivityIndicator color={colors.flameRed} size="small" />
                  ) : (
                    <Icon name="mail" size={iconSize.sm} color={colors.flameRedAccessible} surface={false} />
                  )}
                  <Text style={[iosType.subheadline, iosWeight.semibold, styles.redText]}>
                    {receiptBusy === 'email' ? 'Sending…' : 'Email it'}
                  </Text>
                </Pressable>
              )}
              {receiptError ? (
                <Text accessibilityLiveRegion="polite" style={[iosType.footnote, styles.redText, styles.receiptError]}>
                  {receiptError}
                </Text>
              ) : null}
            </>
          ) : null}
        </View>

        <View style={styles.card}>
          <View style={styles.infoRow}>
            <View style={styles.infoIcon}>
              <Icon name="location" size={iconSize.md} color={colors.textPrimary} surface={false} />
            </View>
            <View style={styles.flexCopy}>
              <Text style={[iosType.footnote, styles.secondaryText]}>{order.status === 'DELIVERED' ? 'Delivered to' : 'Delivery address'}</Text>
              <Text numberOfLines={3} style={[iosType.subheadline, styles.primaryText]}>
                {addressLine}
              </Text>
            </View>
          </View>
          <View style={[styles.cardDivider, styles.infoDivider]} />
          <View style={styles.infoRow}>
            <View style={styles.infoIcon}>
              <Icon name="wallet" size={iconSize.md} color={colors.textPrimary} surface={false} />
            </View>
            <View style={styles.flexCopy}>
              <Text style={[iosType.footnote, styles.secondaryText]}>Payment</Text>
              <Text style={[iosType.subheadline, iosWeight.semibold, {color: paymentStatus.color}]}>
                {paymentStatus.label}
              </Text>
            </View>
          </View>
        </View>

        {order.chefNote ? (
          <View style={styles.card}>
            <Text style={[iosType.footnote, styles.secondaryText]}>Your note for the chef</Text>
            <Text style={[iosType.subheadline, styles.primaryText, styles.noteText]}>{order.chefNote}</Text>
          </View>
        ) : null}

        {order.chefResponseNote && !(journey.kind === 'CLOSED' && journey.timedOut) ? (
          <View style={styles.card}>
            <Text style={[iosType.footnote, styles.secondaryText]}>Note from the chef</Text>
            <Text style={[iosType.subheadline, styles.primaryText, styles.noteText]}>
              {order.chefResponseNote}
            </Text>
          </View>
        ) : null}

        <OrderChangesCard
          applied={aftercare?.changes}
          onAnswered={readOrderAgain}
          order={{
            id: order.id,
            kitchenId: order.kitchenId,
            status: order.status,
            items: order.items.map(item => ({...item, unitPrice: item.unitPrice.amount})),
          }}
          otherName={order.kitchenName}
          who="CUSTOMER"
        />
        <OrderProblemCard
          order={order}
          title={`#${getCustomerOrderDisplayReference(order.id)} from ${order.kitchenName}`}
          total={formatCustomerOrderMoney(order.grandTotal)}
        />
        {order.status === 'DELIVERED' && partnerOffersOn ? <PartnerOffersCard orderId={order.id} /> : null}

        {CUSTOMER_REVIEWS_AVAILABLE && order.status === 'DELIVERED' ? (
          <View style={styles.card}>
            <Text style={[iosType.headline, styles.primaryText]}>How was your order?</Text>
            <Text style={[iosType.subheadline, styles.secondaryText, styles.noteText]}>
              Share a rating and optional feedback about this delivered order.
            </Text>
            <Pressable
              accessibilityLabel="Rate this order"
              accessibilityRole="button"
              onPress={openReview}
              style={({pressed}) => [styles.primaryButton, styles.reviewButton, pressed && styles.pressed]}>
              <Text style={[iosType.headline, styles.whiteText]}>Rate this order</Text>
            </Pressable>
          </View>
        ) : null}

        {order.status === 'PAYMENT_PENDING' && order.checkoutId ? (
          <Pressable
            accessibilityLabel="Continue payment"
            accessibilityRole="button"
            accessibilityState={{disabled: paymentBusy}}
            disabled={paymentBusy}
            onPress={() => {
              void continuePendingPayment();
            }}
            style={({pressed}) => [styles.primaryButton, pressed && styles.pressed]}>
            {paymentBusy ? <ActivityIndicator color={colors.white} size="small" /> : null}
            <Text style={[iosType.headline, styles.whiteText]}>
              {paymentBusy ? 'Please wait…' : 'Continue payment'}
            </Text>
          </Pressable>
        ) : null}

        {inKitchen ? (
          <View style={[styles.card, styles.actionsCard]}>
            <ActionRow icon="phone" label="Contact chef" onPress={showContactChefUnavailable} />
            <ActionRow destructive icon="trash" label="Cancel order" last onPress={cancelOrder} />
          </View>
        ) : null}
      </ScrollView>
    </ScreenShell>
  );
}

const HAIRLINE = StyleSheet.hairlineWidth;

const styles = StyleSheet.create({
  header: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
    backgroundColor: colors.white,
  },
  headerButton: {
    minWidth: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerHelp: {paddingHorizontal: spacing.xs},
  headerTitle: {
    position: 'absolute',
    left: 72,
    right: 72,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  pressed: {opacity: 0.6},
  rowPressed: {backgroundColor: colors.surfaceMuted},
  content: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  primaryText: {color: colors.textPrimary},
  secondaryText: {color: colors.textSecondary},
  redText: {color: colors.flameRedAccessible},
  whiteText: {color: colors.white},
  flexCopy: {minWidth: 0, flex: 1, gap: 2},
  statusBlock: {gap: spacing.xxs},
  codeBlock: {marginTop: spacing.xs, gap: 2},
  statusTitleRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  // Full width: a shrink-to-fit Text keeps its old width when the words change and drops the last one.
  statusTitle: {flex: 1, color: colors.textPrimary},
  map: {borderRadius: radius.lg},
  mapKitchen: {height: 248},
  mapDelivery: {height: 280},
  mapChip: {
    position: 'absolute',
    left: spacing.sm,
    bottom: spacing.sm,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingLeft: spacing.sm,
    paddingRight: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: {width: 0, height: 3},
    elevation: 4,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.success,
  },
  liveDotDone: {backgroundColor: colors.textSecondary},
  stepsOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    padding: spacing.md,
  },
  stepsPanel: {
    alignSelf: 'stretch',
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.xxs,
    borderRadius: 18,
    backgroundColor: colors.white,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 16,
    shadowOffset: {width: 0, height: 6},
    elevation: 6,
  },
  stepsRow: {flexDirection: 'row'},
  stepColumn: {flex: 1, alignItems: 'center', gap: spacing.xs},
  stepLine: {
    position: 'absolute',
    top: 17,
    height: 2,
    backgroundColor: colors.border,
  },
  stepLineLeft: {left: 0, right: '50%'},
  stepLineRight: {left: '50%', right: 0},
  stepLineDone: {backgroundColor: colors.flameRedAccessible},
  stepCircle: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  stepCircleActive: {
    borderColor: colors.flameRedAccessible,
    backgroundColor: colors.flameRedAccessible,
  },
  stepCircleCurrent: {
    shadowColor: colors.flameRed,
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: {width: 0, height: 2},
    elevation: 3,
  },
  stepLabel: {alignSelf: 'stretch', textAlign: 'center', paddingHorizontal: spacing.xxs},
  lockedNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.86)',
  },
  card: {
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: HAIRLINE,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  kitchenRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  cardDivider: {
    height: HAIRLINE,
    marginVertical: spacing.sm,
    backgroundColor: colors.borderStrong,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xxs,
  },
  amountRow: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  totalRow: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: HAIRLINE,
    borderTopColor: colors.borderStrong,
  },
  receiptLink: {
    minHeight: 44,
    marginTop: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  receiptError: {textAlign: 'center'},
  infoRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  infoIcon: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    backgroundColor: colors.surfaceMuted,
  },
  infoDivider: {marginLeft: 48},
  noteText: {marginTop: spacing.xxs},
  primaryButton: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.flameRedAccessible,
  },
  reviewButton: {marginTop: spacing.sm},
  actionsCard: {paddingVertical: 0, paddingRight: 0},
  actionRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  actionRowBody: {
    minHeight: 52,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: spacing.sm,
  },
  hairlineBottom: {borderBottomWidth: HAIRLINE, borderBottomColor: colors.borderStrong},
  skeletonWrap: {padding: spacing.md, gap: spacing.md},
  skeletonHeader: {
    width: '58%',
    height: 28,
    borderRadius: radius.sm,
    backgroundColor: colors.border,
  },
  skeletonMap: {
    height: 248,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonCard: {
    height: 220,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
});
