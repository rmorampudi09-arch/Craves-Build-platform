import React from 'react';
import {useQuery} from '@tanstack/react-query';
import {createPrivateQueryKey} from '../../app/query/queryKeys';
import {useAppSelector} from '../../app/store/hooks';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {isWaiting, orderChangesApi, type AskedChange, type ChangeSide} from './orderChangesApi';

const POLL_MS = 15_000;
const NONE: AskedChange[] = [];

/** The changes both sides asked for on one order. `on` is false while the server does not offer order changes. */
export function useAskedChanges(who: ChangeSide, orderId: string, live: boolean) {
  const on = useAdvancedFeature('order-amendments');
  const userId = useAppSelector(state => state.auth?.identity?.id ?? null);
  const query = useQuery({
    queryKey: userId
      ? createPrivateQueryKey('order-changes', {userId, role: who, entityId: orderId})
      : (['craves', 'v1', 'private', 'order-changes', 'signed-out'] as const),
    queryFn: () => orderChangesApi.asked(who, orderId),
    enabled: on && userId !== null,
    refetchInterval: live ? POLL_MS : false,
  });
  const asked = query.data ?? NONE;
  const now = useNow(asked.some(change => change.status === 'PROPOSED'));
  return {on, asked, now, waiting: asked.find(change => isWaiting(change, now)) ?? null, refetch: query.refetch};
}

/** Whether the customer can still cancel, and the money sent back so far. Null until the server answered. */
export function useOrderAftercare(orderId: string, live: boolean) {
  const userId = useAppSelector(state => state.auth?.identity?.id ?? null);
  const query = useQuery({
    queryKey: userId
      ? createPrivateQueryKey('order-aftercare', {userId, role: 'CUSTOMER', entityId: orderId})
      : (['craves', 'v1', 'private', 'order-aftercare', 'signed-out'] as const),
    queryFn: () => orderChangesApi.aftercare(orderId),
    enabled: userId !== null,
    refetchInterval: live ? POLL_MS : false,
  });
  return {aftercare: query.data ?? null, refetch: query.refetch};
}

/** The clock for "Answer in 9 minutes"; it only ticks while something waits for an answer. */
function useNow(ticking: boolean): number {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    if (!ticking) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}
