import React, {useEffect} from 'react';
import {StatusBar, View} from 'react-native';
import {Provider} from 'react-redux';
import {QueryClientProvider} from '@tanstack/react-query';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {ProblemCard} from '../../features/rider/components/StateCard';
import {colors, loadRiderTheme, spacing, themedStyles, useRiderTheme} from '../../features/rider/theme';
import {RiderStringsProvider} from '../../features/rider/strings/StringsProvider';
import {CrashBoundary} from '../../shared/components/CrashBoundary';
import {appQueryClient} from '../query';
import {store} from '../store/store';
import {RiderNavigator} from './RiderNavigator';
import {RiderSessionContext, useRiderSessionState} from './useRiderSession';

function RiderStatusBar() {
  const night = useRiderTheme() === 'night';
  return <StatusBar barStyle={night ? 'light-content' : 'dark-content'} backgroundColor={colors.surface} />;
}

function SessionRoot() {
  const session = useRiderSessionState();
  return (
    <RiderSessionContext.Provider value={session}>
      <RiderNavigator />
    </RiderSessionContext.Provider>
  );
}

/** A crash in any screen shows the usual "didn't load" card with Try again, in the rider's language. */
const crashed = (retry: () => void) => (
  <View style={styles.crashed}>
    <ProblemCard error={undefined} onRetry={retry} testID="rider-crashed" />
  </View>
);

/** The rider app's root. Same providers as AppProviders, without the customer favourites sync. */
export function RiderApp() {
  useEffect(() => {
    loadRiderTheme();
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <Provider store={store}>
          <QueryClientProvider client={appQueryClient}>
            <RiderStringsProvider>
              <RiderStatusBar />
              <CrashBoundary fallback={crashed}>
                <SessionRoot />
              </CrashBoundary>
            </RiderStringsProvider>
          </QueryClientProvider>
        </Provider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = themedStyles(c => ({
  root: {flex: 1, backgroundColor: c.ground},
  crashed: {flex: 1, justifyContent: 'center', padding: spacing.lg},
}));
