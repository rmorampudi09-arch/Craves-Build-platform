import 'react-native-gesture-handler';
import './src/design/appFontSetup';
import {AppRegistry} from 'react-native';
import {installClientErrorSink} from './src/core/observability/clientErrorSink';
import {installGlobalErrorObservation} from './src/core/observability/globalErrorObservation';
import App from './App';
import {name as appName} from './app.json';

installGlobalErrorObservation();
// A release build reports its errors to Craves's own log; a developer's build does not.
installClientErrorSink('craves');
AppRegistry.registerComponent(appName, () => App);
