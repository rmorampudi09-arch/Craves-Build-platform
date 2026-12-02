import type {DeviceState} from '../native/riderDevice';

/**
 * What can stop or slow a rider, as Home shows it (prototype v15 "can't go online" and "do this soon"):
 * - location / notifications: not allowed. Go online waits for both, as it always has (PhoneReadiness.ready).
 * - gps / alerts: allowed, but location switched off on the phone, or its notifications blocked. Offers can't reach an
 *   online rider then; offline they don't stop going online, so they are to do soon.
 * - battery: battery saver is on; offers may arrive late.
 * - notice: ops left something to read.
 */
export type IssueId = 'location' | 'notifications' | 'gps' | 'alerts' | 'battery' | 'notice';

/** stop: offers can't reach the rider (offline: Go online is locked); soon: worth fixing now; note: to read. */
export type IssueLevel = 'stop' | 'soon' | 'note';

export interface HomeIssue {
  id: IssueId;
  level: IssueLevel;
}

export function homeIssues({
  checked,
  location,
  notifications,
  device,
  online,
  notice,
}: {
  /** Location and notifications were read at least once: until then nothing is known to be off. */
  checked: boolean;
  location: boolean;
  notifications: boolean;
  device: DeviceState | null;
  online: boolean;
  notice: boolean;
}): HomeIssue[] {
  const issues: HomeIssue[] = [];
  if (checked && !location) {
    issues.push({id: 'location', level: 'stop'});
  }
  if (checked && !notifications) {
    issues.push({id: 'notifications', level: 'stop'});
  }
  // Switched off on the phone: shown once allowed (until then the permission is the one thing to fix).
  const off = online ? 'stop' : 'soon';
  if (location && device && !device.locationEnabled) {
    issues.push({id: 'gps', level: off});
  }
  if (notifications && device?.notificationsEnabled === false) {
    issues.push({id: 'alerts', level: off});
  }
  if (device?.powerSaveMode) {
    issues.push({id: 'battery', level: 'soon'});
  }
  if (notice) {
    issues.push({id: 'notice', level: 'note'});
  }
  return issues;
}
