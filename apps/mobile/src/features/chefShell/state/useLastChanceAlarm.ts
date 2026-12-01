import React from 'react';
import {acceptanceCountdown} from '../../../shared/chefAcceptance/chefAcceptance';
import {chefHaptics} from '../../../shared/haptics/chefHaptics';
import {appSounds} from '../../../shared/sound/appSounds';
import type {ChefOperationalOrder} from '../api/chefOperationalApi';

const CHECK_MS = 1000;
const BEAT_MS = 3000;
// A one-second check can land a few ms early; this keeps the beat on a 3 s rhythm.
const BEAT_SLACK_MS = 100;

/** Foreground-only alarm while any order waits in its last chance to be accepted. */
export function useLastChanceAlarm(
  orders: readonly ChefOperationalOrder[] | undefined,
  isAppActive: boolean,
): void {
  const ordersRef = React.useRef(orders);
  ordersRef.current = orders;

  React.useEffect(() => {
    if (!isAppActive) return undefined;
    let lastBeatAt: number | null = null;
    const check = () => {
      const now = Date.now();
      const ringing = (ordersRef.current ?? []).some(
        order =>
          order.status === 'CHEF_ACCEPTANCE_PENDING' &&
          acceptanceCountdown(order.chefAcceptance, now)?.phase === 'LAST_CHANCE',
      );
      if (!ringing) {
        lastBeatAt = null;
      } else if (lastBeatAt === null || now - lastBeatAt >= BEAT_MS - BEAT_SLACK_MS) {
        lastBeatAt = now;
        void appSounds.play('chefNewOrder');
        chefHaptics.lastChanceBeat();
      }
    };
    check();
    const timer = setInterval(check, CHECK_MS);
    return () => clearInterval(timer);
  }, [isAppActive]);
}
