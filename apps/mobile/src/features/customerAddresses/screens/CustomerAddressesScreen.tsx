import React, {useCallback, useState} from 'react';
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
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useQueryClient} from '@tanstack/react-query';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useCustomerBottomNavScroll} from '../../../app/navigation/CustomerBottomNavController';
import type {CustomerProfileStackParamList} from '../../../app/navigation/types';
import {useAppDispatch, useAppSelector} from '../../../app/store/hooks';
import {toAppApiError} from '../../../core/http/apiError';
import {
  borderWidth,
  colors,
  fontWeight,
  iconSize,
  radius,
  spacing,
  touchTarget,
  typography,
} from '../../../design/tokens';
import {Icon} from '../../../shared/components/Icon';
import {TerminalState} from '../../../shared/components/LifecycleStates';
import {ScreenShell} from '../../../shared/components/ScreenShell';
import {SheetModal} from '../../../shared/components/SheetModal';
import {resolveCartAddressSelection} from '../../cart/domain/cartAddressSelection';
import {CART_DELIVERY_QUOTE_CONTRACT_BLOCKER} from '../../cart/domain/cartDeliveryQuote';
import {
  selectCartDependencies,
  selectCartItemCount,
} from '../../cart/state/cartSelectors';
import {refreshCartSnapshot} from '../../cart/state/cartRefresh';
import {cartActions} from '../../cart/state/cartSlice';
import {CustomerEmptyState} from '../../customerEmptyStates/components/CustomerEmptyState';
import {customerEmptyStateAdapters} from '../../customerEmptyStates/customerEmptyStateAdapters';
import {invalidateCustomerHomeFeedQueries} from '../../home/query/homeFeedQueries';
import {customerShellActions} from '../../customerShell/state/customerShellSlice';
import {CustomerAddressesContractError} from '../api/customerAddressesApi';
import {
  customerAddressDisplayLine,
  customerAddressLabel,
  isCustomerAddressDeliveryReady,
  toCustomerBrowsingLocation,
  type CustomerAddress,
} from '../domain/customerAddressContract';
import {
  useCustomerAddressesQuery,
  useDeleteCustomerAddressMutation,
} from '../query/customerAddressQueries';
import {CustomerAddressEditorModal} from './CustomerAddressEditorModal';

type AddressesNavigation = NativeStackNavigationProp<
  CustomerProfileStackParamList,
  'CustomerAddresses'
>;

type FeedbackTone = 'success' | 'warning' | 'error';

interface FeedbackState {
  tone: FeedbackTone;
  message: string;
}

type EditorTarget =
  | {mode: 'add'}
  | {mode: 'edit'; address: CustomerAddress}
  | null;

function AddressesSkeleton() {
  return (
    <View
      accessibilityLabel="Loading saved addresses"
      accessibilityRole="progressbar"
      style={styles.skeletonWrap}>
      {[0, 1].map(item => (
        <View key={item} style={styles.skeletonCard}>
          <View style={styles.skeletonTitle} />
          <View style={styles.skeletonLine} />
          <View style={styles.skeletonLineShort} />
          <View style={styles.skeletonActions} />
        </View>
      ))}
    </View>
  );
}

function addressIconName(address: CustomerAddress): 'home' | 'work' | 'location' {
  if (address.addressLabel === 'HOME') {
    return 'home';
  }
  return address.addressLabel === 'WORK' ? 'work' : 'location';
}

/** One saved address: tap the row to deliver there (or to fix it when it cannot be used); ⋮ opens Edit / Delete. */
function AddressRow({
  address,
  selected,
  busy,
  last,
  onPress,
  onMore,
}: {
  address: CustomerAddress;
  selected: boolean;
  busy: boolean;
  last: boolean;
  onPress: () => void;
  onMore: () => void;
}) {
  const deliveryReady = isCustomerAddressDeliveryReady(address);
  const label = customerAddressLabel(address);
  const contact = [address.recipientName, address.contactPhoneNumber]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={[styles.row, !last && styles.rowDivider]}>
      <Pressable
        accessibilityHint={
          deliveryReady
            ? 'Delivers your order to this address'
            : 'Opens the address so you can add its map pin'
        }
        accessibilityLabel={`${label}, ${customerAddressDisplayLine(address)}`}
        accessibilityRole="radio"
        accessibilityState={{checked: selected, disabled: busy, busy}}
        disabled={busy}
        onPress={onPress}
        style={({pressed}) => [styles.rowMain, pressed && styles.pressed]}>
        <View style={styles.rowIcon}>
          <Icon
            color={selected ? colors.flameRedAccessible : colors.espressoBrown}
            name={addressIconName(address)}
            size={iconSize.md}
            surface={false}
          />
        </View>
        <View style={styles.rowCopy}>
          <View style={styles.labelRow}>
            <Text style={styles.addressLabel}>{label}</Text>
            {selected ? (
              <View style={styles.selectedPill}>
                <Text style={styles.selectedPillText}>Delivering here</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.fullAddress}>{customerAddressDisplayLine(address)}</Text>
          {contact ? <Text style={styles.contact}>{contact}</Text> : null}
          {!deliveryReady ? (
            <Text style={styles.updateNotice}>Map pin missing. Edit to deliver here.</Text>
          ) : null}
        </View>
        <View style={styles.radioSlot}>
          {busy ? (
            <ActivityIndicator color={colors.flameRedAccessible} size="small" />
          ) : (
            <View
              style={[
                styles.radio,
                selected && styles.radioSelected,
                !deliveryReady && styles.radioDisabled,
              ]}>
              {selected ? <View style={styles.radioDot} /> : null}
            </View>
          )}
        </View>
      </Pressable>
      <Pressable
        accessibilityLabel={`More options for ${label}`}
        accessibilityRole="button"
        disabled={busy}
        hitSlop={spacing.xs}
        onPress={onMore}
        style={({pressed}) => [styles.moreButton, pressed && styles.pressed]}>
        <Icon color={colors.textSecondary} name="more" size={iconSize.sm} surface={false} />
      </Pressable>
    </View>
  );
}

/** The ⋮ sheet for one address. Closing is instant, so the editor or the delete dialog can open straight after. */
function AddressMenuSheet({
  address,
  onClose,
  onEdit,
  onDelete,
}: {
  address: CustomerAddress | null;
  onClose: () => void;
  onEdit: (address: CustomerAddress) => void;
  onDelete: (address: CustomerAddress) => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <SheetModal onRequestClose={onClose} visible={address !== null}>
      {address ? (
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xs}]}>
          <View style={styles.sheetGrab} />
          <Text accessibilityRole="header" style={styles.sheetTitle}>
            {customerAddressLabel(address)}
          </Text>
          <Text style={styles.sheetAddress}>{customerAddressDisplayLine(address)}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => onEdit(address)}
            style={({pressed}) => [styles.sheetAction, pressed && styles.pressed]}>
            <Icon color={colors.espressoBrown} name="edit" size={iconSize.md} surface={false} />
            <Text style={styles.sheetActionText}>Edit address</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => onDelete(address)}
            style={({pressed}) => [styles.sheetAction, pressed && styles.pressed]}>
            <Icon color={colors.flameRedAccessible} name="trash" size={iconSize.md} surface={false} />
            <Text style={[styles.sheetActionText, styles.sheetDeleteText]}>Delete address</Text>
          </Pressable>
        </View>
      ) : null}
    </SheetModal>
  );
}

export function CustomerAddressesScreen() {
  const navigation = useNavigation<AddressesNavigation>();
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();
  const addressesQuery = useCustomerAddressesQuery();
  const deleteMutation = useDeleteCustomerAddressMutation();
  const bottomNavScroll = useCustomerBottomNavScroll();
  const selectedLocation = useAppSelector(state => state.customerShell.selectedLocation);
  const cartDependencies = useAppSelector(selectCartDependencies);
  const itemCount = useAppSelector(selectCartItemCount);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deliveringId, setDeliveringId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [editorTarget, setEditorTarget] = useState<EditorTarget>(null);
  const [menuAddress, setMenuAddress] = useState<CustomerAddress | null>(null);

  const performDelete = useCallback(
    async (address: CustomerAddress) => {
      if (deleteMutation.isPending) {
        return;
      }
      setFeedback(null);
      setDeletingId(address.id);
      try {
        await deleteMutation.mutateAsync(address.id);

        if (selectedLocation?.addressId === address.id) {
          dispatch(customerShellActions.locationCleared());
          invalidateCustomerHomeFeedQueries(queryClient);
        }

        if (cartDependencies.address.addressId === address.id) {
          dispatch(
            cartActions.addressDependencyChanged({
              status: 'UNRESOLVED',
              addressId: null,
            }),
          );
          dispatch(
            cartActions.dependencyStatusChanged({
              dependency: 'deliveryQuote',
              status: 'UNRESOLVED',
            }),
          );
        }

        setFeedback({tone: 'success', message: 'Saved address deleted.'});
      } catch (caught) {
        const error = toAppApiError(caught);
        setFeedback({tone: 'error', message: error.message});
      } finally {
        setDeletingId(null);
      }
    },
    [
      cartDependencies.address.addressId,
      deleteMutation,
      dispatch,
      queryClient,
      selectedLocation?.addressId,
    ],
  );

  const confirmDelete = useCallback(
    (address: CustomerAddress) => {
      Alert.alert(
        'Delete saved address?',
        `Delete ${customerAddressLabel(address)}? This cannot be undone.`,
        [
          {text: 'Cancel', style: 'cancel'},
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              performDelete(address).catch(() => undefined);
            },
          },
        ],
      );
    },
    [performDelete],
  );

  const handleDeliverHere = useCallback(
    async (address: CustomerAddress) => {
      if (deliveringId) {
        return;
      }

      const location = toCustomerBrowsingLocation(address);
      if (!location) {
        setFeedback({
          tone: 'error',
          message:
            'Update this address and map its current location before using it for delivery.',
        });
        return;
      }

      setFeedback(null);
      setDeliveringId(address.id);
      const browsingLocationChanged =
        selectedLocation?.addressId !== location.addressId ||
        selectedLocation?.latitude !== location.latitude ||
        selectedLocation?.longitude !== location.longitude;

      dispatch(customerShellActions.locationSelected(location));
      if (browsingLocationChanged) {
        invalidateCustomerHomeFeedQueries(queryClient);
      }

      const transition = resolveCartAddressSelection(
        cartDependencies.address.addressId,
        cartDependencies.deliveryQuote.status,
        address.id,
      );
      dispatch(cartActions.addressDependencyChanged(transition.address));
      if (transition.changed) {
        dispatch(
          cartActions.dependencyStatusChanged({
            dependency: 'deliveryQuote',
            status: transition.deliveryQuoteStatus,
          }),
        );
      }

      if (itemCount === 0) {
        setFeedback({
          tone: 'success',
          message: `${customerAddressLabel(address)} selected for delivery.`,
        });
        setDeliveringId(null);
        return;
      }

      const refresh = await dispatch(refreshCartSnapshot());
      if (refresh.status === 'FAILED') {
        setFeedback({
          tone: 'error',
          message: `Address selected, but the cart could not refresh: ${refresh.error.message}`,
        });
      } else {
        setFeedback({
          tone: 'warning',
          message:
            'Address selected for delivery.',
        });
      }
      setDeliveringId(null);
    },
    [
      cartDependencies.address.addressId,
      cartDependencies.deliveryQuote.status,
      deliveringId,
      dispatch,
      itemCount,
      queryClient,
      selectedLocation,
    ],
  );

  const retry = useCallback(() => {
    addressesQuery.refetch().catch(() => undefined);
  }, [addressesQuery]);

  const openAdd = useCallback(() => {
    setFeedback(null);
    setEditorTarget({mode: 'add'});
  }, []);

  const body = (() => {
    if (addressesQuery.sessionRequired) {
      return (
        <TerminalState
          title="Sign in required"
          description="Your saved addresses are private and require an authenticated customer session."
        />
      );
    }
    if (addressesQuery.isPending) {
      return <AddressesSkeleton />;
    }
    if (addressesQuery.isError) {
      const invalidContract =
        addressesQuery.error instanceof CustomerAddressesContractError;
      return (
        <TerminalState
          illustration="loadError"
          actionLabel="Try again"
          description={
            invalidContract
              ? 'The saved-address response could not be read safely. Try again after the latest app update.'
              : 'Check your connection and try loading your saved addresses again.'
          }
          onAction={retry}
          title="Addresses could not be loaded"
        />
      );
    }
    if (addressesQuery.addresses.length === 0) {
      return (
        <CustomerEmptyState
          model={customerEmptyStateAdapters.noSavedAddresses(false)}
          onAction={actionId => {
            if (actionId === 'ADD_ADDRESS') {
              openAdd();
            }
          }}
          testID="customer-addresses-empty"
        />
      );
    }

    return (
      <View accessibilityRole="radiogroup" style={styles.list}>
        <Text style={styles.sectionLabel}>SAVED ADDRESSES</Text>
        {addressesQuery.addresses.map((address, index) => {
          const selected =
            selectedLocation?.addressId === address.id ||
            cartDependencies.address.addressId === address.id;
          return (
            <AddressRow
              address={address}
              busy={deletingId === address.id || deliveringId === address.id}
              key={address.id}
              last={index === addressesQuery.addresses.length - 1}
              onMore={() => setMenuAddress(address)}
              onPress={() => {
                if (!isCustomerAddressDeliveryReady(address)) {
                  setFeedback(null);
                  setEditorTarget({mode: 'edit', address});
                  return;
                }
                handleDeliverHere(address).catch(caught => {
                  const error = toAppApiError(caught);
                  setFeedback({tone: 'error', message: error.message});
                  setDeliveringId(null);
                });
              }}
              selected={selected}
            />
          );
        })}
      </View>
    );
  })();

  return (
    <>
      <ScreenShell
        edges={['top']}
        keyboardAvoiding={false}
        testID="customer-addresses">
        <View style={styles.root}>
          <View style={styles.header}>
            <Pressable
              accessibilityLabel="Back"
              accessibilityRole="button"
              hitSlop={spacing.sm}
              onPress={() => navigation.goBack()}
              style={({pressed}) => [styles.backButton, pressed && styles.pressed]}>
              <Icon
                name="arrow-left"
                color={colors.espressoBrown}
                size={iconSize.md}
              />
            </Pressable>
            <Text accessibilityRole="header" style={styles.title}>
              My Addresses
            </Text>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            contentContainerStyle={styles.scrollContent}
            onScroll={bottomNavScroll.onScroll}
            refreshControl={
              addressesQuery.sessionRequired ? undefined : (
                <RefreshControl
                  colors={[colors.flameRed]}
                  onRefresh={retry}
                  refreshing={addressesQuery.isRefetching}
                  tintColor={colors.flameRed}
                />
              )
            }
            scrollEventThrottle={bottomNavScroll.scrollEventThrottle}
            showsVerticalScrollIndicator={false}>
            {!addressesQuery.sessionRequired ? (
              <View style={styles.intro}>
                <Text style={styles.introCopy}>
                  Tap an address to deliver your order there.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={openAdd}
                  style={({pressed}) => [styles.addRow, pressed && styles.pressed]}>
                  <Icon color={colors.flameRedAccessible} name="plus" size={iconSize.md} surface={false} />
                  <Text style={styles.addRowText}>Add new address</Text>
                  <Icon color={colors.textSecondary} name="chevron-right" size={iconSize.sm} surface={false} />
                </Pressable>
              </View>
            ) : null}

            {feedback ? (
              <View
                accessibilityRole="alert"
                style={[
                  styles.feedback,
                  feedback.tone === 'error' && styles.feedbackError,
                  feedback.tone === 'warning' && styles.feedbackWarning,
                ]}>
                <Text style={styles.feedbackText}>{feedback.message}</Text>
                {feedback.tone === 'warning' ? (
                  <Text style={styles.feedbackCode}>
                    {CART_DELIVERY_QUOTE_CONTRACT_BLOCKER}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {body}
          </ScrollView>
        </View>
      </ScreenShell>

      <AddressMenuSheet
        address={menuAddress}
        onClose={() => setMenuAddress(null)}
        onDelete={address => {
          setMenuAddress(null);
          confirmDelete(address);
        }}
        onEdit={address => {
          setMenuAddress(null);
          setFeedback(null);
          setEditorTarget({mode: 'edit', address});
        }}
      />

      {editorTarget ? (
        <CustomerAddressEditorModal
          address={editorTarget.mode === 'edit' ? editorTarget.address : undefined}
          addresses={addressesQuery.addresses}
          mode={editorTarget.mode}
          onClose={() => setEditorTarget(null)}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: colors.white},
  header: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    borderBottomWidth: borderWidth.standard,
    borderBottomColor: colors.border,
    backgroundColor: colors.white,
  },
  backButton: {
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  pressed: {opacity: 0.72},
  title: {
    flex: 1,
    textAlign: 'center',
    color: colors.espressoBrown,
    fontSize: typography.heading,
    fontWeight: fontWeight.bold,
  },
  headerSpacer: {width: touchTarget.minimum},
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  intro: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    marginBottom: spacing.md,
    gap: spacing.md,
  },
  introCopy: {
    color: colors.textSecondary,
    fontSize: typography.small,
    lineHeight: 20,
  },
  addRow: {
    minHeight: touchTarget.comfortable,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  addRowText: {
    flex: 1,
    color: colors.flameRedAccessible,
    fontSize: typography.body,
    fontWeight: fontWeight.semibold,
  },
  feedback: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.success,
    backgroundColor: colors.white,
  },
  feedbackWarning: {borderColor: colors.warning},
  feedbackError: {borderColor: colors.error},
  feedbackText: {color: colors.textPrimary, fontSize: typography.small},
  feedbackCode: {
    color: colors.textSecondary,
    fontSize: typography.tiny,
    marginTop: spacing.xs,
  },
  list: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  sectionLabel: {
    color: colors.textSecondary,
    fontSize: typography.tiny,
    fontWeight: fontWeight.semibold,
    letterSpacing: 1,
    marginTop: spacing.xs,
  },
  row: {flexDirection: 'row', alignItems: 'flex-start'},
  rowDivider: {
    borderBottomWidth: borderWidth.standard,
    borderBottomColor: colors.border,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  rowIcon: {paddingTop: 1},
  rowCopy: {flex: 1, minWidth: 0},
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  addressLabel: {
    color: colors.espressoBrown,
    fontSize: typography.body,
    fontWeight: fontWeight.bold,
  },
  selectedPill: {
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.errorSoft,
  },
  selectedPillText: {
    color: colors.flameRedAccessible,
    fontSize: typography.tiny,
    fontWeight: fontWeight.semibold,
  },
  fullAddress: {
    color: colors.textPrimary,
    fontSize: typography.small,
    lineHeight: 20,
    marginTop: spacing.xxs,
  },
  contact: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: spacing.xxs,
  },
  updateNotice: {
    color: colors.warningText,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeight.medium,
    marginTop: spacing.xs,
  },
  radioSlot: {
    width: 24,
    height: 24,
    marginTop: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioSelected: {borderColor: colors.flameRedAccessible},
  radioDisabled: {borderColor: colors.border, backgroundColor: colors.surfaceMuted},
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.flameRedAccessible,
  },
  moreButton: {
    width: 40,
    height: touchTarget.minimum,
    marginTop: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheet: {
    paddingTop: spacing.xs,
    paddingHorizontal: spacing.md,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    backgroundColor: colors.white,
  },
  sheetGrab: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    marginBottom: spacing.md,
    borderRadius: 2,
    backgroundColor: colors.border,
  },
  sheetTitle: {
    color: colors.textPrimary,
    fontSize: 18,
    fontWeight: fontWeight.bold,
  },
  sheetAddress: {
    color: colors.textSecondary,
    fontSize: typography.small,
    lineHeight: 20,
    marginTop: spacing.xxs,
    marginBottom: spacing.sm,
  },
  sheetAction: {
    minHeight: touchTarget.comfortable,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xxs,
    borderTopWidth: borderWidth.standard,
    borderTopColor: colors.border,
  },
  sheetActionText: {
    color: colors.textPrimary,
    fontSize: typography.body,
    fontWeight: fontWeight.semibold,
  },
  sheetDeleteText: {color: colors.flameRedAccessible},
  skeletonWrap: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    gap: spacing.md,
  },
  skeletonCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.white,
    gap: spacing.sm,
  },
  skeletonTitle: {
    width: '38%',
    height: 20,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonLine: {
    width: '100%',
    height: 14,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonLineShort: {
    width: '68%',
    height: 14,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  skeletonActions: {
    width: '100%',
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
});
