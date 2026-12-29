import type {IconName} from '../../shared/components/Icon';
import {bottomMenu} from '../../design/tokens';
import type {CustomerTabRouteName} from './types';

export interface CustomerTabDefinition {
  routeName: CustomerTabRouteName;
  label: string;
  icon: IconName;
}

/** Ordered product contract for the customer bottom navigation. */
export const CUSTOMER_TABS: readonly CustomerTabDefinition[] = [
  {routeName: 'Home', label: 'Home', icon: 'home'},
  // Route keeps its old name; people see Kitchens (owner's pick, 7 Dec 2026: fork and knife).
  {routeName: 'Chefs', label: 'Kitchens', icon: 'meal'},
  {routeName: 'Orders', label: 'Orders', icon: 'orders'},
  {routeName: 'Profile', label: 'Profile', icon: 'account'},
] as const;

export const CUSTOMER_TAB_ACTIVE_COLOR = bottomMenu.activeColor;
export const CUSTOMER_TAB_INACTIVE_COLOR = bottomMenu.inactiveColor;

/**
 * Preserve each tab stack while P26 independently controls only the visual
 * hide/reveal state of the shared bottom-navigation surface.
 */
export const CUSTOMER_TAB_STATE_OPTIONS = {
  lazy: true,
  popToTopOnBlur: false,
} as const;

/**
 * Profile can be opened deeply from Orders/Help. Once Profile loses focus, reset
 * that nested stack so the next explicit Profile-tab press always opens Profile root.
 */
export const CUSTOMER_PROFILE_TAB_STATE_OPTIONS = {
  ...CUSTOMER_TAB_STATE_OPTIONS,
  popToTopOnBlur: true,
} as const;

export function getCustomerTabDefinition(
  routeName: CustomerTabRouteName,
): CustomerTabDefinition {
  const definition = CUSTOMER_TABS.find(tab => tab.routeName === routeName);

  if (!definition) {
    throw new Error(`Unknown customer tab route: ${routeName}`);
  }

  return definition;
}
