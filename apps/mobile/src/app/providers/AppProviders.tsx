import React, {PropsWithChildren} from 'react';
import {StyleSheet} from 'react-native';
import {Provider} from 'react-redux';
import {QueryClientProvider} from '@tanstack/react-query';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {initialWindowMetrics, SafeAreaProvider} from 'react-native-safe-area-context';
import {CustomerFavoritesSyncCoordinator} from '../../features/favorites/offline/CustomerFavoritesSyncCoordinator';
import {appQueryClient} from '../query';
import {store} from '../store/store';

export function AppProviders({children}: PropsWithChildren) {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <Provider store={store}>
          <QueryClientProvider client={appQueryClient}>
            <CustomerFavoritesSyncCoordinator />
            {children}
          </QueryClientProvider>
        </Provider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
});
