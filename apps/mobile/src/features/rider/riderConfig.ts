import Config from 'react-native-config';

export type RiderApiMode = 'mock' | 'live';

/** Mock is the default, so a build without settings never talks to production. */
export const riderApiMode: RiderApiMode =
  Config.CRAVES_RIDER_API_MODE === 'live' ? 'live' : 'mock';

export const isDemo = riderApiMode === 'mock';

/**
 * Keep in step with the rider flavor's versionName in android/app/build.gradle (rider-apk.yml checks); compared with
 * RiderMe.minAppVersion, and sent as appVersion with the phone's FCM token.
 */
export const RIDER_APP_VERSION = '1.4.13';

/** The public pages a store listing names; Profile opens them in the browser. */
export const RIDER_PRIVACY_URL = 'https://craves.in/delivery-partners/privacy/en';
export const RIDER_ACCOUNT_DELETION_URL = 'https://craves.in/account-deletion';

/** Where Update now leads: Google Play allows an app it distributes to update only through Play. */
export const RIDER_APP_DOWNLOAD_URL = 'https://play.google.com/store/apps/details?id=com.cravesapp.rider';

export const EMERGENCY_NUMBER = '112';
