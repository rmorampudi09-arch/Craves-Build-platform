import {DeviceEventEmitter} from 'react-native';
import {riderDevice} from './riderDevice';

// The app's tsconfig has no Node types, so declare the little this test uses.
declare const __dirname: string;
const fs: {readFileSync(file: string, encoding: 'utf8'): string} = require('fs');
const path: {join(...parts: string[]): string} = require('path');

it("hears the native module's switch event until stopped", () => {
  const changed = jest.fn();
  const stop = riderDevice.onChange(changed);
  DeviceEventEmitter.emit('riderDeviceChanged');
  expect(changed).toHaveBeenCalledTimes(1);
  stop();
  DeviceEventEmitter.emit('riderDeviceChanged');
  expect(changed).toHaveBeenCalledTimes(1);
  // The name RiderDeviceModule raises it under.
  const native = fs.readFileSync(path.join(__dirname, '../../../../android/app/src/rider/java/com/cravesapp/RiderDeviceModule.kt'), 'utf8');
  expect(native).toContain('const val CHANGED_EVENT = "riderDeviceChanged"');
});
