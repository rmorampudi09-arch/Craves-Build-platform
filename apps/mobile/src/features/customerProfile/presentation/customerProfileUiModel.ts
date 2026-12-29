import type {IconName} from '../../../shared/components/Icon';
import type {CustomerProfileIdentity} from '../domain/customerProfileContract';

export const CUSTOMER_PROFILE_ROUTE_BLOCKER_REASON =
  'not-registered-in-approved-mobile-route-contract' as const;

export type CustomerProfileMenuAction =
  | 'route-favorites'
  | 'open-group-orders'
  | 'open-party-requests'
  | 'open-team-meals'
  | 'route-taste'
  | 'route-meal-plans'
  | 'route-payments'
  | 'route-referral'
  | 'route-support'
  | 'switch-chef'
  | 'logout';

export interface CustomerProfileMenuRowModel {
  id:
    | 'favorites'
    | 'group-orders'
    | 'party-requests'
    | 'team-meals'
    | 'taste'
    | 'meal-plans'
    | 'payments'
    | 'referral'
    | 'contact'
    | 'switch-chef'
    | 'logout';
  title: string;
  subtitle: string;
  icon: IconName;
  action: CustomerProfileMenuAction;
}

export const CUSTOMER_PROFILE_MENU_ROWS: readonly CustomerProfileMenuRowModel[] = [
  {
    id: 'favorites',
    title: 'Saved',
    subtitle: 'Dishes and home chefs',
    icon: 'heart',
    action: 'route-favorites',
  },
  // Shown only while the server offers group orders (the screen leaves it out otherwise).
  {
    id: 'group-orders',
    title: 'Group orders',
    subtitle: 'Order from one kitchen with friends',
    icon: 'account',
    action: 'open-group-orders',
  },
  // The next two are shown only while the server offers them (the screen leaves them out otherwise).
  {
    id: 'party-requests',
    title: 'Party requests',
    subtitle: 'Prices from chefs for your events',
    icon: 'calendar',
    action: 'open-party-requests',
  },
  {
    id: 'team-meals',
    title: 'Team meals',
    subtitle: 'Meals your company helps pay for',
    icon: 'work',
    action: 'open-team-meals',
  },
  // Shown only while the server keeps taste (the screen leaves it out otherwise).
  {
    id: 'taste',
    title: 'Your taste',
    subtitle: 'Spice, oil and a note for the chef',
    icon: 'meal',
    action: 'route-taste',
  },
  {
    id: 'meal-plans',
    title: 'Meal plans',
    subtitle: 'Your plans and how they work',
    icon: 'calendar-check',
    action: 'route-meal-plans',
  },
  {
    id: 'payments',
    title: 'Payments',
    subtitle: 'UPI, cards and wallets',
    icon: 'wallet',
    action: 'route-payments',
  },
  {
    id: 'referral',
    title: 'Refer a friend',
    subtitle: 'Share Craves with friends',
    icon: 'gift',
    action: 'route-referral',
  },
  {
    id: 'contact',
    title: 'Contact us',
    subtitle: 'Chat, call or email',
    icon: 'headset',
    action: 'route-support',
  },
  {
    id: 'switch-chef',
    title: 'Switch to Chef mode',
    subtitle: 'Use Craves as a chef',
    icon: 'chef',
    action: 'switch-chef',
  },
  {
    id: 'logout',
    title: 'Log out',
    subtitle: 'Sign out of this device',
    icon: 'lock',
    action: 'logout',
  },
] as const;

export function resolveCustomerProfileDisplayName(
  profile: CustomerProfileIdentity,
): string {
  return (
    profile.displayName ??
    profile.firstName ??
    profile.email ??
    'Craves customer'
  );
}

export function resolveCustomerProfilePhoneLabel(
  profile: CustomerProfileIdentity,
): string {
  return profile.registeredPhone.last4
    ? `Phone •••• ${profile.registeredPhone.last4}`
    : 'No phone number on your account';
}
