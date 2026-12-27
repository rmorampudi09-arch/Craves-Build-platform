import 'react-native-gesture-handler';
import {AppRegistry} from 'react-native';
import Config from 'react-native-config';
import {installClientErrorSink} from './src/core/observability/clientErrorSink';
import {installGlobalErrorObservation} from './src/core/observability/globalErrorObservation';
import {name as appName} from './app.json';

installGlobalErrorObservation();
// The rider demo build never calls Craves; every other release build reports its errors to Craves's own log.
if (Config.CRAVES_APP !== 'rider' || Config.CRAVES_RIDER_API_MODE === 'live') {
  installClientErrorSink(Config.CRAVES_APP === 'rider' ? 'rider' : 'craves');
}
// One JS bundle, two Android apps: the rider flavor sets CRAVES_APP=rider; iOS has no flavor and stays customer.
AppRegistry.registerComponent(appName, () =>
  Config.CRAVES_APP === 'rider'
    ? require('./src/app/rider/RiderApp').RiderApp
    : require('./App').default,
);
