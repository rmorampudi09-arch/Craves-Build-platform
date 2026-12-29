/* eslint-env jest */
import 'react-native-gesture-handler/jestSetup';

const {timeoutManager} = require('@tanstack/react-query');

// TanStack Query intentionally keeps cache-GC timers alive in production.
// During Jest runs those long-lived timers must not keep Node alive after the
// assertions have completed. Unref only the test-process timers; application
// runtime timing and cache policy remain unchanged.
timeoutManager.setTimeoutProvider({
  setTimeout: (callback, delay) => {
    const handle = setTimeout(callback, delay);
    handle?.unref?.();
    return handle;
  },
  clearTimeout: handle => clearTimeout(handle),
  setInterval: (callback, delay) => {
    const handle = setInterval(callback, delay);
    handle?.unref?.();
    return handle;
  },
  clearInterval: handle => clearInterval(handle),
});

jest.mock('react-native-config', () => ({
  __esModule: true,
  default: {
    CRAVES_API_BASE_URL: 'https://api.example.invalid',
  },
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
    clear: jest.fn(async () => undefined),
  },
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

jest.mock('expo-modules-core', () => ({
  uuid: {v4: () => require('crypto').randomUUID()},
}));

jest.mock('expo-location', () => ({
  Accuracy: {High: 4},
  PermissionStatus: {GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined'},
  requestForegroundPermissionsAsync: jest.fn(async () => ({
    status: 'granted',
    granted: true,
    canAskAgain: true,
    expires: 'never',
  })),
  getCurrentPositionAsync: jest.fn(async () => ({
    coords: {
      latitude: 17.4483,
      longitude: 78.3915,
      altitude: null,
      accuracy: 10,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now(),
  })),
}));

// Chef menu screens use Expo Image Picker only as a native UI boundary. Keep
// Jest deterministic without loading expo-modules-core's native EventEmitter.
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({
    status: 'granted',
    granted: true,
    canAskAgain: true,
    expires: 'never',
  })),
  launchImageLibraryAsync: jest.fn(async () => ({
    canceled: true,
    assets: [],
  })),
}));

// Native image resizing: screens only need the photo back unchanged.
jest.mock('expo-image-manipulator', () => {
  const context = {
    resize: jest.fn(() => context),
    renderAsync: jest.fn(async () => ({saveAsync: jest.fn(async () => ({uri: 'file:///mock/small.jpg', width: 1600, height: 1200}))})),
  };
  return {SaveFormat: {JPEG: 'jpeg', PNG: 'png', WEBP: 'webp'}, ImageManipulator: {manipulate: jest.fn(() => context)}};
});

// Blur/glass are native visual boundaries. App-level Jest only needs stable
// host components and capability fallbacks, not expo-modules-core emitters.
jest.mock('expo-blur', () => {
  const {View} = require('react-native');
  return {BlurView: View, BlurTargetView: View};
});

jest.mock('expo-glass-effect', () => {
  const {View} = require('react-native');
  return {
    GlassView: View,
    isGlassEffectAPIAvailable: jest.fn(() => false),
    isLiquidGlassAvailable: jest.fn(() => false),
  };
});

// MapLibre Native draws the Ola map; Jest only needs host views and the header manager.
jest.mock('@maplibre/maplibre-react-native', () => {
  const React = require('react');
  const {View} = require('react-native');
  return {
    Map: View,
    Camera: React.forwardRef(() => null),
    TransformRequestManager: {addHeader: jest.fn()},
  };
});

jest.mock('expo-haptics', () => ({
  AndroidHaptics: {Segment_Tick: 'segment-tick'},
  ImpactFeedbackStyle: {Medium: 'medium'},
  NotificationFeedbackType: {Success: 'success'},
  performAndroidHapticsAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
}));

// Native module; screens that offer "Copy" import it at the top.
jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(() => Promise.resolve(true)),
  getStringAsync: jest.fn(() => Promise.resolve('')),
}));

jest.mock('expo-audio', () => ({
  setAudioModeAsync: jest.fn(async () => undefined),
  createAudioPlayer: jest.fn(() => ({
    currentTime: 0,
    play: jest.fn(),
    pause: jest.fn(),
    seekTo: jest.fn(async () => undefined),
  })),
}));

jest.mock('expo-font', () => ({
  useFonts: jest.fn(() => [true, null]),
}));

jest.mock('expo-video', () => {
  const React = require('react');
  const {View} = require('react-native');
  return {
    VideoView: View,
    useVideoPlayer: jest.fn((source, setup) => {
      const setupRef = React.useRef(setup);
      setupRef.current = setup;
      const player = React.useMemo(() => {
        const instance = {
          source,
          play: jest.fn(), pause: jest.fn(), release: jest.fn(),
          addListener: jest.fn(() => ({remove: jest.fn()})),
        };
        setupRef.current?.(instance);
        return instance;
      }, [source]);
      React.useEffect(() => () => player.release(), [player]);
      return player;
    }),
  };
});

jest.mock('@react-native-firebase/auth', () => ({
  getAuth: jest.fn(() => ({})),
  getIdToken: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
  signInWithEmailAndPassword: jest.fn(),
  signInWithCustomToken: jest.fn(),
  signOut: jest.fn(),
}));

jest.mock('react-native-razorpay', () => ({
  __esModule: true,
  default: {
    open: jest.fn(() => Promise.reject(new Error('Razorpay native checkout is mocked in Jest.'))),
  },
}));

// The production Material Design icon package imports its bundled .ttf at
// module load time. Jest does not need the native font renderer to validate
// application behavior, so keep that native asset boundary mocked in tests.
jest.mock('@react-native-vector-icons/material-design-icons', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('react-native-reanimated', () => {
  const Reanimated = require('react-native-reanimated/mock');
  Reanimated.default.call = () => {};
  return Reanimated;
});

// The native Firebase part does not exist in Jest; tests that need push replace these.
jest.mock('@react-native-firebase/messaging', () => ({
  getMessaging: () => ({}),
  getToken: jest.fn(async () => 'test-token'),
  deleteToken: jest.fn(async () => undefined),
  getInitialNotification: jest.fn(async () => null),
  onNotificationOpenedApp: jest.fn(() => () => undefined),
  onTokenRefresh: jest.fn(() => () => undefined),
}));
