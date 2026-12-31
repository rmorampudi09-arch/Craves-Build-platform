import React, {useCallback, useMemo, useRef, useState} from 'react';
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {useNavigation, type NavigationProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useCustomerBottomNavScroll} from '../../../app/navigation/CustomerBottomNavController';
import {
  inboundRouteDedupe,
  type InboundRouteDestination,
} from '../../../app/navigation/inboundRouting';
import type {CustomerProfileStackParamList, CustomerTabParamList} from '../../../app/navigation/types';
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
import {Icon, type IconName} from '../../../shared/components/Icon';
import {TerminalState} from '../../../shared/components/LifecycleStates';
import {ScreenShell} from '../../../shared/components/ScreenShell';
import type {CustomerNotice} from '../../customerShell/api/customerShellApi';
import {PartyOrdersFlow} from '../../partyOrders/PartyOrdersFlow';
import {
  CUSTOMER_NOTIFICATION_CATEGORIES,
  buildCustomerNotificationCategoryCounts,
  filterCustomerNotifications,
  formatCustomerNotificationTimestamp,
  groupCustomerNotifications,
  resolveCustomerNotificationCategory,
  resolveCustomerNotificationDestination,
  type CustomerNotificationCategory,
} from '../domain/customerNotificationsModel';
import {
  CUSTOMER_NOTIFICATION_LIMIT,
  useCustomerNotificationsListQuery,
  useMarkAllCustomerNotificationsRead,
  useMarkCustomerNotificationRead,
} from '../query/customerNotificationQueries';

type NotificationsNavigation = NativeStackNavigationProp<
  CustomerProfileStackParamList,
  'CustomerNotifications'
>;

type NotificationSection = {
  title: 'Today' | 'Earlier';
  data: CustomerNotice[];
};

function NotificationSkeleton() {
  return (
    <View accessibilityLabel="Loading notifications" accessibilityRole="progressbar" style={styles.skeletonWrap}>
      <View style={styles.skeletonHeader} />
      <View style={styles.skeletonRow} />
      <View style={styles.skeletonRow} />
      <View style={styles.skeletonRow} />
    </View>
  );
}

function iconForNotice(notice: CustomerNotice): IconName {
  switch (resolveCustomerNotificationCategory(notice)) {
    case 'ORDERS':
      return 'orders';
    case 'OFFERS':
      return 'heart';
    case 'UPDATES':
      return 'bell';
    case 'OTHER':
      return 'mail';
  }
}

function NotificationRow({notice, onPress}: {notice: CustomerNotice; onPress: () => void}) {
  const unread = notice.readAt === null;
  return (
    <Pressable
      accessibilityHint="Marks this notification read, then opens a validated destination when one is available"
      accessibilityLabel={`${unread ? 'Unread. ' : ''}${notice.title}. ${notice.body}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({pressed}) => [
        styles.noticeRow,
        unread && styles.noticeRowUnread,
        pressed && styles.noticeRowPressed,
      ]}>
      <View style={styles.noticeIcon}>
        <Icon name={iconForNotice(notice)} size={iconSize.md} color={colors.flameRed} />
      </View>
      <View style={styles.noticeCopy}>
        <View style={styles.noticeTitleRow}>
          <Text numberOfLines={2} style={[styles.noticeTitle, unread && styles.noticeTitleUnread]}>
            {notice.title}
          </Text>
          {unread ? <View accessibilityElementsHidden style={styles.unreadDot} /> : null}
        </View>
        <Text numberOfLines={3} style={styles.noticeBody}>
          {notice.body}
        </Text>
        <Text style={styles.noticeTime}>{formatCustomerNotificationTimestamp(notice.createdAt)}</Text>
      </View>
      <Icon name="chevron-right" size={iconSize.sm} color={colors.placeholder} />
    </Pressable>
  );
}

/**
 * P62 implements the empty-cart Notifications reference. It intentionally does
 * not mount SharedViewCartOverlay; P63 owns the active-cart variant.
 */
export function CustomerNotificationsScreen() {
  const navigation = useNavigation<NotificationsNavigation>();
  const bottomNavScroll = useCustomerBottomNavScroll();
  const notificationsQuery = useCustomerNotificationsListQuery();
  const markRead = useMarkCustomerNotificationRead();
  const markAllRead = useMarkAllCustomerNotificationsRead();
  const pendingOpenIds = useRef(new Set<string>());
  const [selectedCategory, setSelectedCategory] = useState<CustomerNotificationCategory>('ALL');
  const [partyOpen, setPartyOpen] = useState(false);

  const notices = useMemo(
    () => notificationsQuery.data ?? [],
    [notificationsQuery.data],
  );
  const counts = useMemo(() => buildCustomerNotificationCategoryCounts(notices), [notices]);
  const filtered = useMemo(
    () => filterCustomerNotifications(notices, selectedCategory),
    [notices, selectedCategory],
  );
  const groups = useMemo(() => groupCustomerNotifications(filtered), [filtered]);
  const sections = useMemo<NotificationSection[]>(
    () => groups.map(group => ({title: group.title, data: group.notices})),
    [groups],
  );
  const unreadCount = notificationsQuery.unreadCount;

  const refresh = useCallback(() => {
    notificationsQuery.refetch().catch(() => undefined);
  }, [notificationsQuery]);

  const markAllDisabled = unreadCount === 0 || markAllRead.isPending;

  const markAll = useCallback(async () => {
    if (markAllDisabled) {
      return;
    }

    try {
      await markAllRead.mutateAsync(
        notices.filter(notice => notice.readAt === null).map(notice => notice.id),
      );
    } catch {
      Alert.alert(
        'Notifications could not be marked read',
        'Please try again.',
      );
    }
  }, [markAllDisabled, markAllRead, notices]);

  const openNotice = useCallback(
    async (notice: CustomerNotice) => {
      if (pendingOpenIds.current.has(notice.id)) {
        return;
      }
      pendingOpenIds.current.add(notice.id);

      try {
        if (notice.readAt === null) {
          try {
            await markRead.mutateAsync(notice.id);
          } catch {
            Alert.alert(
              'Notification could not be marked read',
              'Please try again before opening this notification.',
            );
            return;
          }
        }

        const destination = resolveCustomerNotificationDestination(notice);
        if (!destination) {
          return;
        }
        if (destination.route === 'PartyRequests') {
          setPartyOpen(true);
          return;
        }
        if (destination.route === 'CustomerSettingsDeleteAccount') {
          // Delete account lives in the Profile tab's stack, which this inbox may not be part of.
          navigation
            .getParent<NavigationProp<CustomerTabParamList>>()
            ?.navigate('Profile', {screen: 'CustomerSettingsDeleteAccount', initial: false});
          return;
        }

        if (destination.route === 'CustomPlanRequest') {
          // The inbox is mounted in all four tabs but the meal plan stack only in Home and Profile, so go
          // through the tab navigator; initial: false keeps the plan list under the request.
          navigation.getParent<NavigationProp<CustomerTabParamList>>()?.navigate('Home', {
            screen: 'CustomerSettingsSubscription',
            params: {screen: 'CustomPlanRequest', params: {requestId: destination.requestId}, initial: false},
          });
          return;
        }

        let inboundDestination: InboundRouteDestination;
        if (destination.route === 'CustomerOrderTracking') {
          inboundDestination = {
            kind: 'CUSTOMER_ORDER_TRACKING',
            orderId: destination.orderId,
          };
        } else if (destination.route === 'CustomerKitchenProfile') {
          inboundDestination = {
            kind: 'CUSTOMER_KITCHEN_PROFILE',
            kitchenId: destination.kitchenId,
          };
        } else {
          inboundDestination = {
            kind: 'CUSTOMER_ORDER_DETAIL',
            orderId: destination.orderId,
          };
        }

        if (!inboundRouteDedupe.claim(inboundDestination)) {
          return;
        }

        try {
          if (destination.route === 'CustomerOrderTracking') {
            navigation.navigate('CustomerOrderTracking', {orderId: destination.orderId});
            return;
          }
          if (destination.route === 'CustomerKitchenProfile') {
            navigation.navigate('CustomerKitchenProfile', {kitchenId: destination.kitchenId});
            return;
          }
          navigation.navigate('CustomerOrderDetail', {orderId: destination.orderId});
        } catch {
          inboundRouteDedupe.release(inboundDestination);
        }
      } finally {
        pendingOpenIds.current.delete(notice.id);
      }
    },
    [markRead, navigation],
  );

  const listEmpty = (() => {
    if (notificationsQuery.sessionRequired) {
      return (
        <TerminalState
          title="Sign in required"
          description="Notifications are private to your customer account."
        />
      );
    }
    if (notificationsQuery.isPending) {
      return <NotificationSkeleton />;
    }
    if (notificationsQuery.isError) {
      return (
        <TerminalState
          illustration="loadError"
          title="Notifications could not be loaded"
          description="Check your connection and try again."
          actionLabel="Try again"
          onAction={refresh}
        />
      );
    }
    if (notices.length === 0) {
      return (
        <TerminalState
          illustration="notifications"
          title="No notifications yet"
          description="Order updates, offers and messages from Craves will show up here."
        />
      );
    }
    if (filtered.length === 0) {
      return (
        <View style={styles.emptyCategoryCard}>
          <Text style={styles.emptyCategoryTitle}>Nothing in this category</Text>
          <Text style={styles.emptyCategoryCopy}>Try another notification category.</Text>
        </View>
      );
    }
    return null;
  })();

  const categoryChips = notices.length > 0 ? (
    <ScrollView
      contentContainerStyle={styles.chips}
      horizontal
      showsHorizontalScrollIndicator={false}>
      {CUSTOMER_NOTIFICATION_CATEGORIES.map(category => {
        const selected = selectedCategory === category.id;
        return (
          <Pressable
            accessibilityLabel={`${category.label}, ${counts[category.id]}`}
            accessibilityRole="button"
            accessibilityState={{selected}}
            key={category.id}
            onPress={() => setSelectedCategory(category.id)}
            style={[styles.chip, selected && styles.chipSelected]}>
            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
              {category.label} {counts[category.id]}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  ) : null;

  const showLoadedNotifications =
    !notificationsQuery.sessionRequired &&
    !notificationsQuery.isPending &&
    !notificationsQuery.isError;

  return (
    <ScreenShell edges={['top']} keyboardAvoiding={false} testID="customer-notifications">
      <View style={styles.root}>
        <View style={styles.toolbar}>
          <Text accessibilityRole="header" style={styles.title}>Notifications</Text>
          <Pressable
            accessibilityHint="Marks every notification in your inbox as read"
            accessibilityLabel="Mark all as read"
            accessibilityRole="button"
            accessibilityState={{disabled: markAllDisabled}}
            disabled={markAllDisabled}
            hitSlop={spacing.sm}
            onPress={() => { markAll().catch(() => undefined); }}
            style={({pressed}) => [styles.markAll, (pressed || markAllDisabled) && styles.markAllDimmed]}>
            <Text style={styles.markAllText}>
              {markAllRead.isPending ? 'Marking…' : 'Mark all as read'}
            </Text>
          </Pressable>
        </View>
        <SectionList
          contentContainerStyle={styles.listContent}
          initialNumToRender={12}
          keyExtractor={notice => notice.id}
          ListEmptyComponent={listEmpty}
          ListFooterComponent={
            showLoadedNotifications ? (
              notificationsQuery.v2Available && notificationsQuery.hasNextPage ? (
                <Pressable
                  accessibilityLabel="Load older notifications"
                  accessibilityRole="button"
                  disabled={notificationsQuery.isFetchingNextPage}
                  onPress={() =>
                    notificationsQuery.fetchNextPage().catch(() => undefined)
                  }
                  style={({pressed}) => [
                    styles.loadOlderButton,
                    (pressed || notificationsQuery.isFetchingNextPage) &&
                      styles.noticeRowPressed,
                  ]}>
                  <Text style={styles.loadOlderButtonText}>
                    {notificationsQuery.isFetchingNextPage
                      ? 'Loading…'
                      : 'Load older notifications'}
                  </Text>
                </Pressable>
              ) : !notificationsQuery.v2Available &&
                notices.length === CUSTOMER_NOTIFICATION_LIMIT ? (
                <Text style={styles.boundaryCopy}>
                  Showing your latest notifications.
                </Text>
              ) : null
            ) : null
          }
          ListHeaderComponent={showLoadedNotifications ? categoryChips : null}
          maxToRenderPerBatch={10}
          onScroll={bottomNavScroll.onScroll}
          refreshControl={
            notificationsQuery.sessionRequired ? undefined : (
              <RefreshControl
                colors={[colors.flameRed]}
                onRefresh={refresh}
                refreshing={notificationsQuery.isRefetching}
                tintColor={colors.flameRed}
              />
            )
          }
          renderItem={({item, index, section}) => {
            const first = index === 0;
            const last = index === section.data.length - 1;
            return (
              <View
                style={[
                  styles.noticeCell,
                  first && styles.noticeCellFirst,
                  last && styles.noticeCellLast,
                ]}>
                {!first ? <View style={styles.divider} /> : null}
                <NotificationRow notice={item} onPress={() => openNotice(item)} />
              </View>
            );
          }}
          renderSectionHeader={({section}) => (
            <Text style={styles.groupTitle}>{section.title}</Text>
          )}
          scrollEventThrottle={bottomNavScroll.scrollEventThrottle}
          sections={showLoadedNotifications ? sections : []}
          showsVerticalScrollIndicator={false}
          stickySectionHeadersEnabled={false}
          windowSize={7}
        />
      </View>
      {partyOpen ? <PartyOrdersFlow onClose={() => setPartyOpen(false)} /> : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: colors.white},
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    backgroundColor: colors.white,
  },
  title: {color: colors.espressoBrown, fontSize: typography.hero, fontWeight: fontWeight.bold},
  markAll: {flexShrink: 1, minHeight: touchTarget.minimum, justifyContent: 'center'},
  markAllDimmed: {opacity: 0.5},
  markAllText: {textAlign: 'right', color: colors.flameRed, fontSize: typography.small, fontWeight: fontWeight.semibold},
  listContent: {flexGrow: 1, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xxl},
  chips: {gap: spacing.xs, paddingVertical: spacing.xs, marginBottom: spacing.sm},
  chip: {minHeight: touchTarget.minimum, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: borderWidth.standard, borderColor: colors.borderStrong, backgroundColor: colors.white},
  chipSelected: {borderColor: colors.flameRed, backgroundColor: colors.flameRed},
  chipText: {color: colors.espressoBrown, fontSize: typography.small, fontWeight: fontWeight.semibold},
  chipTextSelected: {color: colors.white},
  groupTitle: {marginTop: spacing.sm, marginBottom: spacing.xs, color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  noticeCell: {borderLeftWidth: borderWidth.standard, borderRightWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white, overflow: 'hidden'},
  noticeCellFirst: {borderTopWidth: borderWidth.standard, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg},
  noticeCellLast: {marginBottom: spacing.sm, borderBottomWidth: borderWidth.standard, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg},
  noticeRow: {minHeight: 104, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, backgroundColor: colors.white},
  noticeRowUnread: {backgroundColor: colors.white},
  noticeRowPressed: {backgroundColor: colors.surfaceMuted},
  noticeIcon: {width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white, borderWidth: borderWidth.standard, borderColor: colors.creamDeep},
  noticeCopy: {minWidth: 0, flex: 1},
  noticeTitleRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  noticeTitle: {minWidth: 0, flex: 1, color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.semibold},
  noticeTitleUnread: {fontWeight: fontWeight.bold},
  unreadDot: {width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colors.flameRed},
  noticeBody: {marginTop: spacing.xxs, color: colors.textSecondary, fontSize: typography.small},
  noticeTime: {marginTop: spacing.xs, color: colors.placeholder, fontSize: typography.tiny},
  divider: {height: borderWidth.standard, marginLeft: 72, backgroundColor: colors.border},
  emptyCategoryCard: {minHeight: 180, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  emptyCategoryTitle: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  emptyCategoryCopy: {marginTop: spacing.xs, color: colors.textSecondary, fontSize: typography.small},
  loadOlderButton: {
    alignItems: 'center',
    alignSelf: 'center',
    borderColor: colors.flameRed,
    borderRadius: radius.pill,
    borderWidth: borderWidth.standard,
    justifyContent: 'center',
    marginVertical: spacing.md,
    minHeight: touchTarget.minimum,
    paddingHorizontal: spacing.lg,
  },
  loadOlderButtonText: {
    color: colors.flameRed,
    fontSize: typography.small,
    fontWeight: fontWeight.semibold,
  },
  boundaryCopy: {marginTop: spacing.sm, textAlign: 'center', color: colors.textSecondary, fontSize: typography.tiny},
  skeletonWrap: {gap: spacing.sm},
  skeletonHeader: {height: 52, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted},
  skeletonRow: {height: 104, borderRadius: radius.lg, backgroundColor: colors.white},
});
