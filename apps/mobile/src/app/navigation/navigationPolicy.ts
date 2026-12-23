import type {
  NavigationDomain,
  RegisteredRouteName,
} from './types';

export interface RouteChromePolicy {
  bottomNavigationVisible: boolean;
  viewCartEligible: boolean;
  immersive: boolean;
}

const DOMAIN_DEFAULTS: Record<NavigationDomain, RouteChromePolicy> = {
  Auth: {
    bottomNavigationVisible: false,
    viewCartEligible: false,
    immersive: true,
  },
  Customer: {
    bottomNavigationVisible: true,
    viewCartEligible: true,
    immersive: false,
  },
  Chef: {
    bottomNavigationVisible: true,
    viewCartEligible: false,
    immersive: false,
  },
  Transactional: {
    bottomNavigationVisible: false,
    viewCartEligible: false,
    immersive: true,
  },
  Modal: {
    bottomNavigationVisible: false,
    viewCartEligible: false,
    immersive: true,
  },
};

/**
 * Authentication/account-resolution routes and focused customer utilities are
 * immersive. Standard Customer tab roots intentionally fall through to the
 * Customer domain default.
 */
const CURRENT_IMMERSIVE_ROUTES: ReadonlySet<RegisteredRouteName> = new Set([
  'Splash',
  'RoleSelection',
  'PhoneSignIn',
  'EmailSignIn',
  'OtpVerification',
  'GuestSupportChat',
  'ForgotPassword',
  'PasswordResetSent',
  'AccountUnavailable',
  'AccountRouter',
  'CustomerRegistration',
  'CustomerAccountStatus',
  'ChefApplication',
  'ChefRegistration',
  'ChefAccountStatus',
  'StartupError',
  'CustomerHomeSearch',
  'CustomerAskCraves',
  'CustomerFilterSort',
  'CustomerDishDetail',
  'CustomerDishIngredients',
  'CustomerKitchenProfile',
  'CustomerOrderDetail',
  'CustomerOrderTracking',
  'CustomerOrderReview',
  'CustomerProfileEdit',
  'CustomerTaste',
  'CustomerFavorites',
  'CustomerPaymentMethods',
  'CustomerCart',
  'CustomerNotifications',
  'CustomerAddresses',
  'CustomerSettings',
  'CustomerSettingsNotifications',
  'CustomerSettingsPrivacySecurity',
  'CustomerSettingsDeleteAccount',
  'CustomerSettingsChangePassword',
  'CustomerSettingsLanguage',
  'CustomerSettingsAppearance',
  'CustomerSettingsAbout',
  'CustomerSettingsShare',
  'CustomerSettingsReferral',
  'CustomerShareInvitation',
  'CustomerSettingsSupport',
  'CustomerSettingsSubscription',
  'CustomerSettingsLegal',
  'CustomerSupportChat',
]);

/** Tab pages whose rows run to the right edge: the floating cart would sit on their buttons, so it stays on the food pages. */
const ROUTES_WITHOUT_CART: ReadonlySet<RegisteredRouteName> = new Set([
  'Orders',
  'CustomerOrdersRoot',
  'Profile',
  'CustomerProfileRoot',
]);

const IMMERSIVE_POLICY: RouteChromePolicy = {
  bottomNavigationVisible: false,
  viewCartEligible: false,
  immersive: true,
};

export function resolveRouteChromePolicy(
  domain: NavigationDomain,
  routeName?: RegisteredRouteName,
): RouteChromePolicy {
  if (routeName && CURRENT_IMMERSIVE_ROUTES.has(routeName)) {
    return IMMERSIVE_POLICY;
  }

  if (routeName && ROUTES_WITHOUT_CART.has(routeName)) {
    return {...DOMAIN_DEFAULTS[domain], viewCartEligible: false};
  }

  return DOMAIN_DEFAULTS[domain];
}

export function isCurrentImmersiveRoute(routeName: RegisteredRouteName): boolean {
  return CURRENT_IMMERSIVE_ROUTES.has(routeName);
}
