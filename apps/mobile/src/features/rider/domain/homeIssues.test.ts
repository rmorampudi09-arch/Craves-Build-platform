import type {DeviceState} from '../native/riderDevice';
import {homeIssues} from './homeIssues';

const device = (overrides: Partial<DeviceState> = {}): DeviceState => ({
  manufacturer: 'xiaomi',
  ignoringBatteryOptimizations: true,
  powerSaveMode: false,
  locationEnabled: true,
  notificationsEnabled: true,
  fullScreenAllowed: true,
  overlayAllowed: true,
  overlayPossible: true,
  ...overrides,
});
const base = {checked: true, location: true, notifications: true, device: device(), online: false, notice: false};

describe('homeIssues', () => {
  it('finds nothing on a phone that is set up', () => {
    expect(homeIssues(base)).toEqual([]);
  });

  it('says nothing is off before the phone has answered', () => {
    expect(homeIssues({...base, checked: false, location: false, notifications: false, device: null})).toEqual([]);
  });

  it('stops Go online exactly when it always waited: location or notifications not allowed', () => {
    expect(homeIssues({...base, location: false, notifications: false})).toEqual([
      {id: 'location', level: 'stop'},
      {id: 'notifications', level: 'stop'},
    ]);
  });

  it('asks for location to be switched on soon while offline, and as a must once online', () => {
    const off = {...base, device: device({locationEnabled: false, notificationsEnabled: false})};
    expect(homeIssues(off)).toEqual([
      {id: 'gps', level: 'soon'},
      {id: 'alerts', level: 'soon'},
    ]);
    expect(homeIssues({...off, online: true})).toEqual([
      {id: 'gps', level: 'stop'},
      {id: 'alerts', level: 'stop'},
    ]);
  });

  it('asks only for the permission while location is both not allowed and switched off', () => {
    expect(homeIssues({...base, location: false, device: device({locationEnabled: false})})).toEqual([{id: 'location', level: 'stop'}]);
  });

  it('lists battery saver to do soon and a notice to read', () => {
    expect(homeIssues({...base, online: true, notice: true, device: device({powerSaveMode: true})})).toEqual([
      {id: 'battery', level: 'soon'},
      {id: 'notice', level: 'note'},
    ]);
  });
});
