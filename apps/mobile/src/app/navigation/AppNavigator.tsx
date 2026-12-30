import React from 'react';
import {Linking, StyleSheet, View} from 'react-native';
import {
  CommonActions,
  NavigationContainer,
  createNavigationContainerRef,
  type ParamListBase,
} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import type {RootStackParamList} from './types';
import {
  inboundRouteDedupe,
  parseInboundUrl,
  resolveInboundRoute,
  type InboundRouteCandidate,
  type InboundRouteContext,
  type InboundRouteDestination,
} from './inboundRouting';
import {
  captureProcessRestorationSnapshot,
  toRestorationNavigatePayload,
  type NavigationStateLike,
  type ProcessRestorationSnapshot,
  type ProductRole,
} from './processRestoration';
import {processRestorationStorage} from './processRestorationStorage';
import {CustomerRootNavigator} from './CustomerRootNavigator';
import {ChefRootNavigator} from './ChefRootNavigator';
import {useAppDispatch, useAppSelector} from '../store/hooks';
import {trackAction, trackScreen} from '../../core/observability/observability';
import {resolveReducedMotionAnimation} from '../../design/motion';
import {useReducedMotionPreference} from '../../design/reducedMotion';
import {useBootstrap} from '../../features/auth/hooks/useBootstrap';
import {useSessionLifecycle} from '../../features/auth/hooks/useSessionLifecycle';
import {AccountDeletionProvider} from '../../features/accountDeletion/state/AccountDeletionProvider';
import {switchChefToCustomerRole} from '../../features/chefProfile/state/chefProfileRoleSwitch';
import {switchCustomerToChefRole} from '../../features/customerProfile/state/customerProfileRoleSwitch';
import {initialPushNotice, onPushNoticeOpened, usePushRegistration, type PushNotice} from '../../features/notifications/push/pushNotices';
import {AppUpdatePrompt} from '../../features/appUpdate/AppUpdatePrompt';
import {KeepItGate} from '../../features/accountDeletion/components/KeepItGate';
import {AccountUnavailableScreen} from '../../features/accountDeletion/screens/AccountUnavailableScreen';
import {useIdentitySync} from '../../features/accountDeletion/state/useIdentitySync';
import {SplashScreen} from '../../features/auth/screens/SplashScreen';
import {SplashDoneContext} from '../../features/auth/components/CravesWordmark';
import {RoleSelectionScreen} from '../../features/auth/screens/RoleSelectionScreen';
import {PhoneSignInScreen} from '../../features/auth/screens/PhoneSignInScreen';
import {GuestSupportChatRouteScreen} from '../../features/supportChat/screens/SupportChatRouteScreens';
import {EmailSignInScreen} from '../../features/auth/screens/EmailSignInScreen';
import {OtpVerificationScreen} from '../../features/auth/screens/OtpVerificationScreen';
import {ForgotPasswordScreen} from '../../features/auth/screens/ForgotPasswordScreen';
import {PasswordResetSentScreen} from '../../features/auth/screens/PasswordResetSentScreen';
import {CustomerRegistrationScreen} from '../../features/auth/screens/CustomerRegistrationScreen';
import {CustomerAccountStatusScreen} from '../../features/auth/screens/CustomerAccountStatusScreen';
import {ChefRegistrationScreen} from '../../features/auth/screens/ChefRegistrationScreen';
import {ChefAccountStatusScreen} from '../../features/auth/screens/ChefAccountStatusScreen';
import {ChefOnboardingScreen} from '../../features/chefOnboarding/screens/ChefOnboardingScreen';
import {StartupErrorScreen} from '../../features/auth/screens/StartupErrorScreen';
import {AccountRouterScreen} from '../../features/auth/screens/AccountRouterScreen';
import {AuthVideoBackground} from '../../features/auth/components/AuthVideoBackground';
import {useFonts} from 'expo-font';
import {useIosFonts} from '../../design/iosType';
import {loginFontAssets} from '../../features/auth/components/loginVisuals';
import {parseReferralInviteUrl, referralInviteStorage} from '../../features/auth/storage/referralInviteStorage';
import type {
  AccountResolution,
  ChefApplicationStatus,
} from '../../features/auth/domain/types';
import type {AuthState} from '../../features/auth/state/authSlice';
import {pageColumnLayout} from '../../shared/components/WideLayout';

const AuthStack = createNativeStackNavigator<RootStackParamList>();
const ResolutionStack = createNativeStackNavigator<RootStackParamList>();
const CustomerStack = createNativeStackNavigator<RootStackParamList>();
const ChefStack = createNativeStackNavigator<RootStackParamList>();
const navigationRef = createNavigationContainerRef<ParamListBase>();
const authCanvasStyles = StyleSheet.create({root: {flex: 1}});
const authVideoOptions = {contentStyle: {backgroundColor: 'transparent'}};

function useAuthStackScreenOptions() {
  const reduceMotionEnabled = useReducedMotionPreference();
  return React.useMemo(
    () => ({
      headerShown: false,
      // A plain crossfade keeps the shared white sheet anchored while it glides between heights.
      animation: resolveReducedMotionAnimation(
        'fade' as const,
        reduceMotionEnabled,
      ),
    }),
    [reduceMotionEnabled],
  );
}

function AuthNavigator() {
  const screenOptions = useAuthStackScreenOptions();
  const [authScene, setAuthScene] = React.useState('RoleSelection');
  const [fontsLoaded, fontError] = useFonts(loginFontAssets);
  const fontsReady = fontsLoaded || Boolean(fontError);
  return (
    <View style={authCanvasStyles.root}>
      <AuthVideoBackground
        enabled={authScene !== 'ForgotPassword' && authScene !== 'PasswordResetSent' && authScene !== 'AccountUnavailable' && authScene !== 'GuestSupportChat'} />
      {fontsReady ? <AuthStack.Navigator
        screenOptions={screenOptions}
        initialRouteName="RoleSelection"
        screenListeners={({route}) => ({
          focus: () => setAuthScene(route.name),
        })}>
        <AuthStack.Screen name="RoleSelection" component={RoleSelectionScreen} options={authVideoOptions} />
        <AuthStack.Screen name="PhoneSignIn" component={PhoneSignInScreen} options={authVideoOptions} />
        <AuthStack.Screen name="EmailSignIn" component={EmailSignInScreen} options={authVideoOptions} />
        <AuthStack.Screen name="OtpVerification" component={OtpVerificationScreen} options={authVideoOptions} />
        <AuthStack.Screen name="GuestSupportChat" component={GuestSupportChatRouteScreen} />
        <AuthStack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
        <AuthStack.Screen name="PasswordResetSent" component={PasswordResetSentScreen} />
        <AuthStack.Screen name="AccountUnavailable">
          {({route}) => <AccountUnavailableScreen signedIn={route.params.signedIn} />}
        </AuthStack.Screen>
      </AuthStack.Navigator> : null}
    </View>
  );
}

function AccountResolutionNavigator() {
  const screenOptions = useAuthStackScreenOptions();
  return (
    <ResolutionStack.Navigator screenOptions={screenOptions} initialRouteName="AccountRouter">
      <ResolutionStack.Screen name="AccountRouter" component={AccountRouterScreen} />
    </ResolutionStack.Navigator>
  );
}

function CustomerAccountNavigator({
  resolution,
}: {
  resolution: Extract<AccountResolution, {flow: 'CUSTOMER'}>;
}) {
  const screenOptions = useAuthStackScreenOptions();
  const fontsReady = useIosFonts();

  if (resolution.onboardingStatus === 'READY') {
    return fontsReady ? <CustomerRootNavigator /> : null;
  }

  return (
    <CustomerStack.Navigator
      screenOptions={screenOptions}
      initialRouteName="CustomerRegistration">
      <CustomerStack.Screen name="CustomerRegistration" component={CustomerRegistrationScreen} />
      <CustomerStack.Screen name="CustomerAccountStatus" component={CustomerAccountStatusScreen} />
    </CustomerStack.Navigator>
  );
}

function ChefAccountNavigator({
  resolution,
}: {
  resolution: Exclude<AccountResolution, {flow: 'CUSTOMER'}>;
}) {
  const screenOptions = useAuthStackScreenOptions();

  if (resolution.flow === 'CHEF') {
    return <ChefRootNavigator />;
  }

  const status: ChefApplicationStatus = resolution.onboardingStatus;

  // The step-by-step application decides between its form and status page; the older screens stay as its fallback.
  return (
    <ChefStack.Navigator screenLayout={pageColumnLayout} screenOptions={screenOptions} initialRouteName="ChefApplication">
      <ChefStack.Screen name="ChefApplication" component={ChefOnboardingScreen} />
      <ChefStack.Screen name="ChefRegistration" component={ChefRegistrationScreen} />
      <ChefStack.Screen
        name="ChefAccountStatus"
        component={ChefAccountStatusScreen}
        initialParams={{status}}
      />
    </ChefStack.Navigator>
  );
}

function AuthenticatedNavigator({resolution}: {resolution: AccountResolution | null}) {
  if (!resolution) {
    return <AccountResolutionNavigator />;
  }

  if (resolution.flow === 'CUSTOMER') {
    return <CustomerAccountNavigator resolution={resolution} />;
  }

  return <ChefAccountNavigator resolution={resolution} />;
}

function inboundContextFromAuth(auth: AuthState): InboundRouteContext {
  if (auth.bootstrapStatus !== 'authenticated') {
    return {
      authenticated: false,
      authorizedRole: null,
      productReady: false,
    };
  }

  const resolution = auth.accountResolution;
  if (!resolution) {
    return {
      authenticated: true,
      authorizedRole: null,
      productReady: false,
    };
  }

  if (resolution.flow === 'CUSTOMER') {
    return {
      authenticated: true,
      authorizedRole: 'CUSTOMER',
      productReady: resolution.onboardingStatus === 'READY',
    };
  }

  if (resolution.flow === 'CHEF') {
    return {
      authenticated: true,
      authorizedRole: 'CHEF',
      productReady: true,
    };
  }

  return {
    authenticated: true,
    authorizedRole: resolution.authorizedRole,
    productReady: false,
  };
}

function productRoleFromAuth(auth: AuthState): ProductRole | null {
  const context = inboundContextFromAuth(auth);
  return context.productReady ? context.authorizedRole : null;
}

function navigationRootMatchesRole(role: ProductRole): boolean {
  if (!navigationRef.isReady()) return false;
  const routeNames = navigationRef.getRootState().routeNames;
  return role === 'CUSTOMER'
    ? routeNames.includes('Home') &&
        routeNames.includes('Chefs') &&
        routeNames.includes('Orders') &&
        routeNames.includes('Profile')
    : routeNames.includes('ChefTabs');
}

function currentRouteMatches(destination: InboundRouteDestination): boolean {
  const currentRoute = navigationRef.getCurrentRoute();
  if (!currentRoute) {
    return false;
  }
  const params = currentRoute.params as Record<string, unknown> | undefined;

  switch (destination.kind) {
    case 'CUSTOMER_HOME':
      return currentRoute.name === 'CustomerHomeRoot';
    case 'CHEF_HOME':
      return currentRoute.name === 'Dashboard';
    case 'CUSTOMER_ORDER_DETAIL':
      return (
        currentRoute.name === 'CustomerOrderDetail' &&
        params?.orderId === destination.orderId
      );
    case 'CUSTOMER_ORDER_TRACKING':
      return (
        currentRoute.name === 'CustomerOrderTracking' &&
        params?.orderId === destination.orderId
      );
    case 'CHEF_ORDER_DETAIL':
      return currentRoute.name === 'ChefOrderDetail' && params?.orderId === destination.orderId;
    case 'CUSTOMER_KITCHEN_PROFILE':
      return (
        currentRoute.name === 'CustomerKitchenProfile' &&
        params?.kitchenId === destination.kitchenId
      );
    case 'CUSTOMER_NOTICES':
      return currentRoute.name === 'CustomerNotifications';
    case 'CHEF_NOTICES':
      return currentRoute.name === 'ChefNotifications';
  }
}

function dispatchInboundDestination(destination: InboundRouteDestination) {
  switch (destination.kind) {
    case 'CUSTOMER_HOME':
      navigationRef.dispatch(CommonActions.navigate({name: 'Home'}));
      return;
    case 'CHEF_HOME':
      navigationRef.dispatch(
        CommonActions.navigate({name: 'ChefTabs', params: {screen: 'Dashboard'}}),
      );
      return;
    case 'CUSTOMER_ORDER_DETAIL':
      navigationRef.dispatch(
        CommonActions.navigate({
          name: 'Orders',
          // initial: false keeps My Orders under the order, so Back and the tab return to the list.
          params: {
            screen: 'CustomerOrderDetail',
            params: {orderId: destination.orderId},
            initial: false,
          },
        }),
      );
      return;
    case 'CUSTOMER_ORDER_TRACKING':
      navigationRef.dispatch(
        CommonActions.navigate({
          name: 'Orders',
          params: {
            screen: 'CustomerOrderTracking',
            params: {orderId: destination.orderId},
            initial: false,
          },
        }),
      );
      return;
    case 'CHEF_ORDER_DETAIL':
      navigationRef.dispatch(
        CommonActions.navigate({
          name: 'ChefOrderDetail',
          params: {orderId: destination.orderId},
        }),
      );
      return;
    case 'CUSTOMER_KITCHEN_PROFILE':
      navigationRef.dispatch(
        CommonActions.navigate({
          name: 'Chefs',
          params: {
            screen: 'CustomerKitchenProfile',
            params: {kitchenId: destination.kitchenId},
          },
        }),
      );
      return;
    case 'CUSTOMER_NOTICES':
      navigationRef.dispatch(
        CommonActions.navigate({name: 'Home', params: {screen: 'CustomerNotifications', initial: false}}),
      );
      return;
    case 'CHEF_NOTICES':
      navigationRef.dispatch(CommonActions.navigate({name: 'ChefNotifications'}));
  }
}

export function AppNavigator({restoreLastScreen = false}: {restoreLastScreen?: boolean}) {
  const status = useBootstrap();
  useSessionLifecycle();
  useIdentitySync();
  const auth = useAppSelector(state => state.auth);
  const dispatch = useAppDispatch();
  usePushRegistration(auth.bootstrapStatus === 'anonymous', productRoleFromAuth(auth));
  const [splashDismissed, setSplashDismissed] = React.useState(false);
  const authRef = React.useRef(auth);
  const pendingInboundRef = React.useRef<InboundRouteCandidate | null>(null);
  const pendingNoticeRef = React.useRef<PushNotice | null>(null);
  const pendingRestorationRef = React.useRef<ProcessRestorationSnapshot | null>(null);
  const restorationLoadedRef = React.useRef(false);
  const restorationSettledRef = React.useRef(false);
  const initialLinkCheckedRef = React.useRef(false);
  const initialInboundWinsRef = React.useRef(false);
  const lastObservedRouteRef = React.useRef<string | null>(null);
  authRef.current = auth;

  const attemptInboundRoute = React.useCallback((candidate: InboundRouteCandidate) => {
    const resolution = resolveInboundRoute(candidate, inboundContextFromAuth(authRef.current));

    if (resolution.status === 'DEFER') {
      pendingInboundRef.current = candidate;
      return;
    }

    if (resolution.status === 'BLOCKED') {
      pendingInboundRef.current = null;
      return;
    }

    if (!navigationRef.isReady()) {
      pendingInboundRef.current = candidate;
      return;
    }

    const role = productRoleFromAuth(authRef.current);
    if (!role || !navigationRootMatchesRole(role)) {
      pendingInboundRef.current = candidate;
      return;
    }

    const {destination} = resolution;
    pendingInboundRef.current = null;

    if (currentRouteMatches(destination) || !inboundRouteDedupe.claim(destination)) {
      return;
    }

    try {
      dispatchInboundDestination(destination);
    } catch {
      inboundRouteDedupe.release(destination);
      pendingInboundRef.current = candidate;
    }
  }, []);

  /** One phone gets both the customer's and the chef's notices, so the app first changes to the side the notice is for. */
  const openNotice = React.useCallback(
    (notice: PushNotice) => {
      const role = productRoleFromAuth(authRef.current);
      if (!role) {
        pendingNoticeRef.current = notice;
        return;
      }
      pendingNoticeRef.current = null;
      if (!notice.role || notice.role === role) {
        attemptInboundRoute(notice.open);
        return;
      }
      const changeRole = role === 'CUSTOMER' ? switchCustomerToChefRole : switchChefToCustomerRole;
      changeRole(dispatch).then(
        () => attemptInboundRoute(notice.open),
        () => undefined,
      );
    },
    [attemptInboundRoute, dispatch],
  );

  const flushPendingInboundRoute = React.useCallback(() => {
    if (pendingNoticeRef.current) {
      openNotice(pendingNoticeRef.current);
      return;
    }
    const pending = pendingInboundRef.current;
    if (pending) {
      attemptInboundRoute(pending);
    }
  }, [attemptInboundRoute, openNotice]);

  const flushPendingRestoration = React.useCallback(() => {
    if (
      restorationSettledRef.current ||
      !restorationLoadedRef.current ||
      !initialLinkCheckedRef.current ||
      !navigationRef.isReady()
    ) {
      return;
    }

    const role = productRoleFromAuth(authRef.current);
    if (!role || !navigationRootMatchesRole(role)) return;

    if (initialInboundWinsRef.current) {
      restorationSettledRef.current = true;
      return;
    }

    const snapshot = pendingRestorationRef.current;
    if (!snapshot) {
      restorationSettledRef.current = true;
      return;
    }

    if (snapshot.role !== role) {
      pendingRestorationRef.current = null;
      restorationSettledRef.current = true;
      processRestorationStorage.clear().catch(() => undefined);
      return;
    }

    const payload = toRestorationNavigatePayload(snapshot);
    pendingRestorationRef.current = null;
    restorationSettledRef.current = true;
    if (!payload) {
      processRestorationStorage.clear().catch(() => undefined);
      return;
    }

    navigationRef.dispatch(CommonActions.navigate(payload));
  }, []);

  const persistCurrentRestoration = React.useCallback(() => {
    if (!restorationSettledRef.current || !navigationRef.isReady()) return;
    const role = productRoleFromAuth(authRef.current);
    if (!role || !navigationRootMatchesRole(role)) return;

    const snapshot = captureProcessRestorationSnapshot(
      navigationRef.getRootState() as unknown as NavigationStateLike,
      role,
    );
    if (snapshot) {
      processRestorationStorage.write(snapshot).catch(() => undefined);
    }
  }, []);

  const handleNavigationReadyOrChange = React.useCallback(() => {
    flushPendingInboundRoute();
    flushPendingRestoration();
    persistCurrentRestoration();

    if (!navigationRef.isReady()) return;
    const routeName = navigationRef.getCurrentRoute()?.name;
    if (!routeName || lastObservedRouteRef.current === routeName) return;
    lastObservedRouteRef.current = routeName;
    trackScreen(routeName, {
      role: productRoleFromAuth(authRef.current) ?? 'AUTH',
    });
  }, [flushPendingInboundRoute, flushPendingRestoration, persistCurrentRestoration]);

  React.useEffect(() => {
    let active = true;
    // A fresh launch (app swiped out of Recents) always starts on the role's Home.
    if (!restoreLastScreen) {
      processRestorationStorage.clear().catch(() => undefined);
      restorationLoadedRef.current = true;
      flushPendingRestoration();
      return;
    }
    processRestorationStorage
      .read()
      .then(snapshot => {
        if (!active) return;
        pendingRestorationRef.current = snapshot;
        restorationLoadedRef.current = true;
        flushPendingRestoration();
      })
      .catch(() => {
        if (!active) return;
        pendingRestorationRef.current = null;
        restorationLoadedRef.current = true;
        flushPendingRestoration();
      });

    return () => {
      active = false;
    };
  }, [flushPendingRestoration, restoreLastScreen]);

  React.useEffect(() => {
    flushPendingInboundRoute();

    if (auth.bootstrapStatus === 'anonymous') {
      pendingNoticeRef.current = null;
      pendingRestorationRef.current = null;
      restorationSettledRef.current = true;
      inboundRouteDedupe.reset();
      processRestorationStorage.clear().catch(() => undefined);
      return;
    }

    flushPendingRestoration();
  }, [
    auth.bootstrapStatus,
    auth.accountResolution,
    flushPendingInboundRoute,
    flushPendingRestoration,
  ]);

  React.useEffect(() => {
    let active = true;

    const handleUrl = (url: string, initial: boolean) => {
      const invite = parseReferralInviteUrl(url);
      if (invite) {
        referralInviteStorage.save(invite).catch(() => undefined);
        trackAction('inbound_link_received', {initial, recognized: true});
        return;
      }
      const candidate = parseInboundUrl(url);
      trackAction('inbound_link_received', {initial, recognized: Boolean(candidate)});
      if (!candidate) return;
      if (initial) {
        initialInboundWinsRef.current = true;
      }
      attemptInboundRoute(candidate);
    };

    Promise.all([Linking.getInitialURL(), initialPushNotice()])
      .then(([url, notice]) => {
        if (!active) return;
        if (url) {
          handleUrl(url, true);
        }
        if (notice) {
          initialInboundWinsRef.current = true;
          openNotice(notice);
        }
        initialLinkCheckedRef.current = true;
        flushPendingRestoration();
      })
      .catch(() => {
        if (!active) return;
        initialLinkCheckedRef.current = true;
        flushPendingRestoration();
      });

    const subscription = Linking.addEventListener('url', event => handleUrl(event.url, false));
    const stopNotices = onPushNoticeOpened(openNotice);
    return () => {
      active = false;
      subscription.remove();
      stopNotices();
    };
  }, [attemptInboundRoute, flushPendingRestoration, openNotice]);

  const bootstrapReady = status !== 'idle' && status !== 'restoring';
  const canRenderNavigator = bootstrapReady && status !== 'error';

  return (
    <View style={styles.root}>
      {status === 'error' ? <StartupErrorScreen /> : null}
      {canRenderNavigator ? (
        <SplashDoneContext.Provider value={splashDismissed}>
          <NavigationContainer
            ref={navigationRef}
            onReady={handleNavigationReadyOrChange}
            onStateChange={handleNavigationReadyOrChange}>
            {auth.bootstrapStatus === 'authenticated' ? (
              // The delete-request strip belongs to the resolved product screens, never to sign-in or account resolution.
              auth.accountResolution ? (
                <AccountDeletionProvider>
                  <KeepItGate>
                    <AuthenticatedNavigator resolution={auth.accountResolution} />
                  </KeepItGate>
                </AccountDeletionProvider>
              ) : (
                <AuthenticatedNavigator resolution={null} />
              )
            ) : (
              <AuthNavigator />
            )}
          </NavigationContainer>
        </SplashDoneContext.Provider>
      ) : null}
      {!splashDismissed ? (
        <SplashScreen
          readyToLeave={bootstrapReady}
          movesToWelcome={() =>
            navigationRef.isReady() &&
            navigationRef.getCurrentRoute()?.name === 'RoleSelection'
          }
          onFinish={() => setSplashDismissed(true)}
        />
      ) : (
        <AppUpdatePrompt />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
