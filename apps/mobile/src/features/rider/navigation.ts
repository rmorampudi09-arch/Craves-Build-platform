import {createContext, useContext, useEffect, useRef} from 'react';
import {BackHandler} from 'react-native';
import {useNavigation, type NavigatorScreenParams} from '@react-navigation/native';
import type {NativeStackNavigationProp, NativeStackScreenProps} from '@react-navigation/native-stack';
import type {ReceivedOffer} from './domain/offerTiming';

export type RiderStackParamList = {
  /** The first screen when more than one language is switched on (prototype v15 "Language"). */
  Language: undefined;
  Phone: undefined;
  /** autoRead: the SMS can be read with no tap (the rider template, RiderSmsCodeModule.startRetriever). */
  Otp: {phone: string; autoRead?: boolean};
  AccountStatus: undefined;
  Terms: {mode: 'accept' | 'view'};
  Privacy: undefined;
  Tabs: NavigatorScreenParams<RiderTabParamList> | undefined;
  /** first: opened by itself right after the first pay terms, so it starts on "You're ready". */
  /** at: the one setting to open on, from Home's "finish this to go online" pop-up. */
  PhoneSetup: {first?: boolean; at?: string} | undefined;
  GoOnline: undefined;
  Offer: ReceivedOffer;
  Trip: undefined;
  TripDetail: {tripId: string};
  Payouts: undefined;
  Help: undefined;
  Notice: undefined;
  /** How you get orders (app 1.3.3, R-06). */
  Rules: undefined;
  /** Profile's own pages (app 1.4.4, ProfilePages): the app's language, Day or Night, the accident cover, the rider's data. */
  ChooseLanguage: undefined;
  ScreenTheme: undefined;
  Insurance: undefined;
  YourData: undefined;
  Sos: {tripId?: string};
  DevPanel: undefined;
};

export type RiderTabParamList = {
  Home: undefined;
  Earnings: undefined;
  Profile: undefined;
};

export type RiderNav = NativeStackNavigationProp<RiderStackParamList>;
export type RiderScreenProps<T extends keyof RiderStackParamList> = NativeStackScreenProps<
  RiderStackParamList,
  T
>;

// P6-04: accepting the first pay terms opens the next step by itself (phone setup) instead of leaving the rider on Home.
let afterGate: 'PhoneSetup' | null = null;
/** Set by the terms screen once the first terms are accepted; Home opens it when the working screens appear. */
export const openAfterGate = (screen: 'PhoneSetup') => {
  afterGate = screen;
};
/** The step to open now, once (null when none). */
export const takeAfterGate = () => {
  const screen = afterGate;
  afterGate = null;
  return screen;
};

/** What the app shell (src/app/rider) gives rider screens, so they never import features/auth. */
export interface RiderShell {
  riderId: string;
  signOut(): Promise<void>;
}

export const RiderShellContext = createContext<RiderShell>({
  riderId: '',
  signOut: async () => undefined,
});

export const useRiderShell = () => useContext(RiderShellContext);

/**
 * Android's back button goes back a step inside a screen (the apply steps, one phone setting), but only while that screen
 * is on top (SOS and the demo panel close first). Without `back` the phone's Back works as usual.
 */
export function useStepBack(back?: () => void) {
  const navigation = useNavigation<RiderNav>();
  const latest = useRef(back);
  latest.current = back;
  const enabled = Boolean(back);
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused() || !latest.current) {
        return false;
      }
      latest.current();
      return true;
    });
    return () => subscription.remove();
  }, [enabled, navigation]);
}
