import type {NavigatorScreenParams} from '@react-navigation/native';
import type {AuthRole, ChefApplicationStatus} from '../../features/auth/domain/types';

/**
 * Current registered route parameters. Existing auth/account screens intentionally
 * continue to consume this flat list while product navigators are introduced as
 * typed nested domains without creating a second navigation container.
 *
 * Privacy boundary: auth routes carry only non-sensitive flow context. Email,
 * phone, OTP, password and other credentials remain in component/module memory.
 */
export type RootStackParamList = {
  Splash: undefined;
  RoleSelection: undefined;
  PhoneSignIn: {role: AuthRole};
  EmailSignIn: {role: AuthRole};
  OtpVerification: {role: AuthRole};
  GuestSupportChat: undefined;
  ForgotPassword: {role: AuthRole};
  PasswordResetSent: {role: AuthRole};
  AccountUnavailable: {signedIn: boolean};
  AccountRouter: undefined;
  CustomerRegistration: undefined;
  CustomerAccountStatus: undefined;
  ChefApplication: undefined;
  ChefRegistration: undefined;
  ChefAccountStatus: {status?: ChefApplicationStatus};
  StartupError: undefined;
};

export type AuthStackParamList = Pick<
  RootStackParamList,
  | 'Splash'
  | 'RoleSelection'
  | 'PhoneSignIn'
  | 'EmailSignIn'
  | 'OtpVerification'
  | 'GuestSupportChat'
  | 'ForgotPassword'
  | 'PasswordResetSent'
  | 'AccountUnavailable'
  | 'StartupError'
>;

export type CustomerAccountStackParamList = Pick<
  RootStackParamList,
  'AccountRouter' | 'CustomerRegistration' | 'CustomerAccountStatus'
>;

export type ChefAccountStackParamList = Pick<
  RootStackParamList,
  'AccountRouter' | 'ChefApplication' | 'ChefRegistration' | 'ChefAccountStatus'
>;

export type CustomerFilterSortRouteParams = {
  origin: 'HOME' | 'CHEFS';
};

export type CustomerDishDetailRouteParams = {menuItemId: string};
export type CustomerDishIngredientsRouteParams = {menuItemId: string};
export type CustomerKitchenProfileRouteParams = {kitchenId: string};
export type CustomerOrderRouteParams = {orderId: string};

export type CustomerDishDetailStackParamList = {
  CustomerDishDetail: CustomerDishDetailRouteParams;
  CustomerDishIngredients: CustomerDishIngredientsRouteParams;
  CustomerKitchenProfile: CustomerKitchenProfileRouteParams;
};

export type CustomerOrderDetailStackParamList = {
  CustomerOrderDetail: CustomerOrderRouteParams;
  CustomerOrderTracking: CustomerOrderRouteParams;
  CustomerOrderReview: CustomerOrderRouteParams;
};

export type CustomerCartStackParamList = {CustomerCart: undefined};
export type CustomerPaymentMethodsStackParamList = {CustomerPaymentMethods: undefined};

export type CustomerHomeStackParamList = {
  CustomerHomeRoot: undefined;
  CustomerHomeSearch: undefined;
  /** `text`: what was typed in search, to start the question with. */
  CustomerAskCraves: {text?: string} | undefined;
  CustomerNotifications: undefined;
  CustomerSettingsSubscription: NavigatorScreenParams<CustomerMealPlanStackParamList> | undefined;
  CustomerFilterSort: CustomerFilterSortRouteParams;
} & CustomerDishDetailStackParamList &
  CustomerOrderDetailStackParamList &
  CustomerCartStackParamList &
  CustomerPaymentMethodsStackParamList;

export type CustomerChefsStackParamList = {
  CustomerChefsRoot: undefined;
  CustomerNotifications: undefined;
  CustomerFilterSort: CustomerFilterSortRouteParams;
} & CustomerDishDetailStackParamList &
  CustomerOrderDetailStackParamList &
  CustomerCartStackParamList &
  CustomerPaymentMethodsStackParamList;

export type CustomerOrdersStackParamList = {
  CustomerOrdersRoot: undefined;
  CustomerNotifications: undefined;
} & CustomerDishDetailStackParamList &
  CustomerOrderDetailStackParamList &
  CustomerCartStackParamList &
  CustomerPaymentMethodsStackParamList;

/** P75 registers the complete customer Settings child-route surface. */
export type CustomerSettingsChildStackParamList = {
  CustomerSettingsNotifications: undefined;
  CustomerSettingsPrivacySecurity: undefined;
  CustomerSettingsChangePassword: undefined;
  CustomerSettingsDeleteAccount: undefined;
  CustomerSettingsLanguage: undefined;
  CustomerSettingsAppearance: undefined;
  CustomerSettingsAbout: undefined;
  CustomerSettingsShare: undefined;
  CustomerSettingsReferral: undefined;
  CustomerShareInvitation: undefined;
  CustomerSettingsSupport: undefined;
  CustomerSettingsSubscription: NavigatorScreenParams<CustomerMealPlanStackParamList> | undefined;
  /** Which legal text to show; Terms when missing (e.g. a restored route). */
  CustomerSettingsLegal: {document: 'terms' | 'privacy'} | undefined;
};

export type CustomerProfileStackParamList = {
  CustomerProfileRoot: undefined;
  CustomerProfileEdit: undefined;
  CustomerTaste: undefined;
  CustomerAddresses: undefined;
  CustomerFavorites: undefined;
  CustomerNotifications: undefined;
  CustomerSettings: undefined;
  /** `orderId`: opened from an order ("Help"), so the assistant knows which order. */
  CustomerSupportChat: {orderId?: string} | undefined;
} & CustomerSettingsChildStackParamList &
  CustomerDishDetailStackParamList &
  CustomerOrderDetailStackParamList &
  CustomerCartStackParamList &
  CustomerPaymentMethodsStackParamList;

/** Nested stack mounted under the existing `CustomerSettingsSubscription` route (Home and Profile stacks). */
export type CustomerMealPlanStackParamList = {
  MealPlans: undefined;
  MealPlanDetail: {planId: string};
  MealPlanReview: {planId: string};
  MealPlanAddress: undefined;
  MealPlanPayment: {planId: string; subscriptionId?: string};
  MealPlanActivated: {subscriptionId: string};
  MyMealPlan: {subscriptionId: string};
  MealPlanMeal: {subscriptionId: string; occurrenceId: string};
  MealPlanHistory: undefined;
  MealPlanHowItWorks: undefined;
  CustomPlanBuilder: undefined;
  CustomPlanPickChef: {
    isoDayOfWeek: number;
    replace?: {requestId: string; mealId: string; mealSlotCode: 'BREAKFAST' | 'LUNCH' | 'DINNER'};
  };
  CustomPlanPickDish: {
    isoDayOfWeek: number;
    mealSlotCode: 'BREAKFAST' | 'LUNCH' | 'DINNER';
    chefIdentityId: string;
    kitchenId: string;
    kitchenName: string;
    blockedMenuItemIds: string[];
    replace?: {requestId: string; mealId: string};
  };
  CustomPlanReview: undefined;
  CustomPlanRequest: {requestId: string};
  CustomPlanMealAnswer: {requestId: string; mealId: string};
  CustomPlanPay: {requestId: string};
};

export type CustomerTabParamList = {
  Home: NavigatorScreenParams<CustomerHomeStackParamList> | undefined;
  Chefs: NavigatorScreenParams<CustomerChefsStackParamList> | undefined;
  Orders: NavigatorScreenParams<CustomerOrdersStackParamList> | undefined;
  Profile: NavigatorScreenParams<CustomerProfileStackParamList> | undefined;
};

export type CustomerTabRouteName = keyof CustomerTabParamList;
export type CustomerStackRouteName =
  | keyof CustomerHomeStackParamList
  | keyof CustomerChefsStackParamList
  | keyof CustomerOrdersStackParamList
  | keyof CustomerProfileStackParamList;

/** P90 completes the authorized Chef Orders stack through read-only Completed history. */
export type ChefOrdersStackParamList = {
  ChefOrdersPreparing: undefined;
  ChefOrdersNew: undefined;
  ChefOrdersReady: undefined;
  ChefOrdersCompleted: undefined;
  ChefOrdersScheduled: undefined;
};

/** P108 adds the fail-closed Chef App Preferences route while preserving existing profile flows. */
export type ChefProfileStackParamList = {
  ChefProfileHome: undefined;
  ChefBusinessInformation: undefined;
  /** `from: 'earnings'`: opened from the Earnings tab, so Back returns there. */
  ChefPayoutHistory: {from?: 'earnings'} | undefined;
  ChefSubscriptionPlan: undefined;
  ChefAppPreferences: undefined;
  ChefSupport: undefined;
  ChefReferral: undefined;
  ChefReferralEarnings: undefined;
  ChefKitchenSchedule: undefined;
  ChefScheduledOrders: undefined;
  ChefReviews: undefined;
  ChefSecurity: undefined;
  ChefDeleteAccount: undefined;
  ChefBankAccount: {from?: 'earnings' | 'home'} | undefined;
  ChefEditProfile: undefined;
};

/** P80 establishes Chef product ownership without pre-implementing later Chef surfaces. */
export type ChefTabParamList = {
  Dashboard: undefined;
  Orders: NavigatorScreenParams<ChefOrdersStackParamList> | undefined;
  /** `segment: 'plans'`: open on Meal plans (a meal-plan notification). */
  Menu: {segment?: 'plans'} | undefined;
  /** `openWithdraw`: Home's Withdraw button opens the withdraw sheet on arrival. */
  Earnings: {openWithdraw?: boolean} | undefined;
  Profile: NavigatorScreenParams<ChefProfileStackParamList> | undefined;
};

export type ChefOrderDetailRouteParams = {orderId: string};
export type ChefMenuItemDetailRouteParams = {menuItemId: string};
export type ChefMenuItemEditRouteParams = {menuItemId: string};

/** P95 adds the focused edit route while preserving the existing P94 create route. */
export type ChefProductStackParamList = {
  ChefTabs: NavigatorScreenParams<ChefTabParamList> | undefined;
  ChefOrderDetail: ChefOrderDetailRouteParams;
  ChefMenuItemDetail: ChefMenuItemDetailRouteParams;
  /** `copyOfMenuItemId`: open the form pre-filled from that dish ("Duplicate dish"). */
  /** `prefill`: a dish read from a menu photo, for the chef to check and save. */
  ChefAddMenuItem: {copyOfMenuItemId?: string; prefill?: {itemName: string; price: string; description: string}} | undefined;
  ChefEditMenuItem: ChefMenuItemEditRouteParams;
  /** `step: 2` opens a plan on its meals ("Schedule" on a plan card). */
  ChefMealPlanEditor: {planId?: string; step?: 2};
  ChefNotifications: undefined;
  ChefDailyLimits: {planId?: string};
  ChefMealHours: undefined;
  ChefPlanRequests: undefined;
  ChefPlanRequest: {requestId: string};
  ChefPlanSwapQuestion: {requestId: string; suggestionId: string};
  ChefSupportTicket: {caseId?: string; orderId?: string; topic?: string};
  /** `orderId`: opened from an order page ("Problem with this order?"). */
  ChefSupportChat: {orderId?: string} | undefined;
};

export type ChefTabRouteName = keyof ChefTabParamList;
export type ChefOrdersStackRouteName = keyof ChefOrdersStackParamList;
export type ChefProfileStackRouteName = keyof ChefProfileStackParamList;
export type ChefProductStackRouteName = keyof ChefProductStackParamList;

export type CustomerDomainParamList = CustomerAccountStackParamList & CustomerTabParamList;
export type ChefDomainParamList =
  ChefAccountStackParamList &
  ChefTabParamList &
  ChefOrdersStackParamList &
  ChefProfileStackParamList &
  ChefProductStackParamList;
export type TransactionalStackParamList = CustomerCartStackParamList & CustomerPaymentMethodsStackParamList;

export type NavigationDomainParamLists = {
  Auth: AuthStackParamList;
  Customer: CustomerDomainParamList;
  Chef: ChefDomainParamList;
  Transactional: TransactionalStackParamList;
  Modal: never;
};

export type NavigationDomain = keyof NavigationDomainParamLists;
export type RegisteredRouteName =
  | keyof RootStackParamList
  | CustomerTabRouteName
  | CustomerStackRouteName
  | ChefTabRouteName
  | ChefOrdersStackRouteName
  | ChefProfileStackRouteName
  | ChefProductStackRouteName;
