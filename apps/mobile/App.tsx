import React from 'react';
import {StatusBar} from 'react-native';
import {AppProviders} from './src/app/providers/AppProviders';
import {AppNavigator} from './src/app/navigation/AppNavigator';
import {CrashBoundary} from './src/shared/components/CrashBoundary';
import {TerminalState} from './src/shared/components/LifecycleStates';
import {colors} from './src/design/tokens';
const crashed=(retry:()=>void)=><TerminalState title="Something went wrong" actionLabel="Try again" onAction={retry} testID="app-crashed"/>;
export default function App(){return <AppProviders><StatusBar barStyle="dark-content" backgroundColor={colors.cream}/><CrashBoundary fallback={crashed}><AppNavigator/></CrashBoundary></AppProviders>}
