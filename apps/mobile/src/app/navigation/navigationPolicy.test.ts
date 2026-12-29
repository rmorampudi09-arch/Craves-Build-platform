import {
  isCurrentImmersiveRoute,
  resolveRouteChromePolicy,
} from './navigationPolicy';

describe('navigationPolicy', () => {
  it('keeps authentication and account-resolution routes immersive', () => {
    expect(isCurrentImmersiveRoute('PhoneSignIn')).toBe(true);
    expect(isCurrentImmersiveRoute('CustomerAccountStatus')).toBe(true);
    expect(isCurrentImmersiveRoute('ChefAccountStatus')).toBe(true);

    expect(resolveRouteChromePolicy('Customer', 'CustomerAccountStatus')).toEqual({
      bottomNavigationVisible: false,
      viewCartEligible: false,
      immersive: true,
    });
  });

  it('shows the menu and the floating cart on the food tabs', () => {
    for (const routeName of ['Home', 'Chefs'] as const) {
      expect(resolveRouteChromePolicy('Customer', routeName)).toEqual({
        bottomNavigationVisible: true,
        viewCartEligible: true,
        immersive: false,
      });
    }
  });

  it('keeps focused customer utility and detail routes immersive', () => {
    for (const routeName of [
      'CustomerHomeSearch',
      'CustomerFilterSort',
      'CustomerDishDetail',
      'CustomerDishIngredients',
      'CustomerKitchenProfile',
      'CustomerSupportChat',
      'CustomerOrderReview',
      'CustomerProfileEdit',
      'CustomerFavorites',
      'CustomerPaymentMethods',
      'CustomerSettingsDeleteAccount',
    ] as const) {
      expect(isCurrentImmersiveRoute(routeName)).toBe(true);
      expect(resolveRouteChromePolicy('Customer', routeName)).toEqual({
        bottomNavigationVisible: false,
        viewCartEligible: false,
        immersive: true,
      });
    }
  });

  it('keeps Cart immersive and suppresses View Cart', () => {
    expect(isCurrentImmersiveRoute('CustomerCart')).toBe(true);
    expect(resolveRouteChromePolicy('Customer', 'CustomerCart')).toEqual({
      bottomNavigationVisible: false,
      viewCartEligible: false,
      immersive: true,
    });
    expect(resolveRouteChromePolicy('Transactional', 'CustomerCart')).toEqual({
      bottomNavigationVisible: false,
      viewCartEligible: false,
      immersive: true,
    });
  });

  it('keeps the menu but not the floating cart on Orders and Profile', () => {
    for (const routeName of ['Orders', 'CustomerOrdersRoot', 'Profile', 'CustomerProfileRoot'] as const) {
      expect(resolveRouteChromePolicy('Customer', routeName)).toEqual({
        bottomNavigationVisible: true,
        viewCartEligible: false,
        immersive: false,
      });
    }
    expect(resolveRouteChromePolicy('Customer', 'Home').viewCartEligible).toBe(true);
  });

  it('never makes customer cart chrome eligible in the chef domain', () => {
    expect(resolveRouteChromePolicy('Chef')).toEqual({
      bottomNavigationVisible: true,
      viewCartEligible: false,
      immersive: false,
    });
  });

  it('keeps transactional and modal domains immersive by default', () => {
    expect(resolveRouteChromePolicy('Transactional')).toEqual({
      bottomNavigationVisible: false,
      viewCartEligible: false,
      immersive: true,
    });
    expect(resolveRouteChromePolicy('Modal')).toEqual({
      bottomNavigationVisible: false,
      viewCartEligible: false,
      immersive: true,
    });
  });
});
