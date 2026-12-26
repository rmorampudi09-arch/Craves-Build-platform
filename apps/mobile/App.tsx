import React from 'react';
import {StatusBar} from 'react-native';
import {AppProviders} from './src/app/providers/AppProviders';
import {AppNavigator} from './src/app/navigation/AppNavigator';
import {colors} from './src/design/tokens';
import {AppErrorBoundary} from './src/shared/components/AppErrorBoundary';
export default function App(){return <AppErrorBoundary><AppProviders><StatusBar barStyle="dark-content" backgroundColor={colors.cream}/><AppNavigator/></AppProviders></AppErrorBoundary>}
