import {bottomMenu, colors} from '../../design/tokens';
import {
  CUSTOMER_PROFILE_TAB_STATE_OPTIONS,
  CUSTOMER_TAB_ACTIVE_COLOR,
  CUSTOMER_TAB_INACTIVE_COLOR,
  CUSTOMER_TAB_STATE_OPTIONS,
  CUSTOMER_TABS,
  getCustomerTabDefinition,
} from './customerTabs';

describe('customerTabs', () => {
  it('registers the required customer tabs in product order', () => {
    expect(CUSTOMER_TABS.map(tab => tab.routeName)).toEqual([
      'Home',
      'Chefs',
      'Orders',
      'Profile',
    ]);
    expect(CUSTOMER_TABS.map(tab => tab.label)).toEqual([
      'Home',
      'Kitchens',
      'Orders',
      'Profile',
    ]);
  });

  it('uses Craves red for the active tab and softer gray for inactive icons and labels', () => {
    expect(CUSTOMER_TAB_ACTIVE_COLOR).toBe(colors.flameRedAccessible);
    expect(CUSTOMER_TAB_INACTIVE_COLOR).toBe(bottomMenu.inactiveColor);
    expect(CUSTOMER_TAB_INACTIVE_COLOR).not.toBe(colors.black);
  });

  it('keeps each tab navigator mounted instead of popping its stack on blur', () => {
    expect(CUSTOMER_TAB_STATE_OPTIONS).toEqual({
      lazy: true,
      popToTopOnBlur: false,
    });
  });

  it('resets only the Profile nested stack after leaving a deep profile route', () => {
    expect(CUSTOMER_PROFILE_TAB_STATE_OPTIONS).toEqual({
      lazy: true,
      popToTopOnBlur: true,
    });
  });

  it('maps every route to an explicit accessible icon definition', () => {
    expect(getCustomerTabDefinition('Home').icon).toBe('home');
    expect(getCustomerTabDefinition('Chefs').icon).toBe('meal');
    expect(getCustomerTabDefinition('Orders').icon).toBe('orders');
    expect(getCustomerTabDefinition('Profile').icon).toBe('account');
  });
});
