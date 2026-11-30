import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {createPrivateQueryKey} from '../../../app/query/queryKeys';
import {useAppSelector} from '../../../app/store/hooks';
import {useCustomPlansConfig} from '../../customPlans/query/customPlanQueries';
import {chefPlanRequestApi, type ChefSuggestionInput} from '../api/chefPlanRequestApi';

const DOMAIN = 'chef-plan-requests';
const STALE_MS = 30_000;
const POLL_MS = 60_000;

// Same private-scope shape as the other chef domains, so logout and role switches clear it.
export const chefPlanRequestQueryPrefix = ['craves', 'v1', 'private', DOMAIN] as const;

export type ChefPlanRequestResource = 'list' | 'request' | 'week';

export function createChefPlanRequestQueryKey(
  identityId: string,
  resource: ChefPlanRequestResource,
  entityId?: string,
) {
  return createPrivateQueryKey(DOMAIN, {
    userId: identityId,
    role: 'CHEF',
    filters: {resource},
    entityId,
  });
}

export function invalidateChefPlanRequests(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({queryKey: chefPlanRequestQueryPrefix});
}

function useChefPlanQuery<T>(
  resource: ChefPlanRequestResource,
  entityId: string | null | undefined,
  fetcher: (signal: AbortSignal) => Promise<T>,
  allowed: boolean,
  refetchInterval?: number,
) {
  const identityId = useAppSelector(state => state.auth.identity?.id ?? null);
  const queryKey =
    allowed && identityId !== null && (entityId === undefined || Boolean(entityId))
      ? createChefPlanRequestQueryKey(identityId, resource, entityId ?? undefined)
      : null;
  return useQuery({
    queryKey: queryKey ?? ([...chefPlanRequestQueryPrefix, 'disabled', resource] as const),
    queryFn: ({signal}) => fetcher(signal),
    enabled: queryKey !== null,
    staleTime: STALE_MS,
    refetchInterval,
  });
}

/** `poll` is for the list screen only; it refetches every 60 s while mounted. */
export function useChefPlanRequestsQuery({poll = false}: {poll?: boolean} = {}) {
  const {enabled} = useCustomPlansConfig();
  return useChefPlanQuery(
    'list',
    undefined,
    signal => chefPlanRequestApi.list(signal),
    enabled,
    poll ? POLL_MS : undefined,
  );
}

export function useChefPlanRequestQuery(requestId: string | null | undefined) {
  const {enabled} = useCustomPlansConfig();
  return useChefPlanQuery(
    'request',
    requestId,
    signal => chefPlanRequestApi.get(requestId as string, signal),
    enabled,
  );
}

export function useChefPlanWeekQuery(
  requestId: string | null | undefined,
  mealId: string | null | undefined,
  enabled: boolean,
) {
  const {enabled: featureOn} = useCustomPlansConfig();
  return useChefPlanQuery(
    'week',
    requestId && mealId ? `${requestId}|${mealId}` : null,
    signal => chefPlanRequestApi.week(requestId as string, mealId as string, signal),
    featureOn && enabled,
  );
}

export function useChefPlanRequestActions(requestId: string) {
  const queryClient = useQueryClient();
  const {mutateAsync, isPending} = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    // Also after a failure: a 409 means our copy of the request is stale.
    onSettled: () => invalidateChefPlanRequests(queryClient),
  });
  const act = (run: () => Promise<unknown>) => mutateAsync(run).then(() => undefined);
  return {
    accept: (mealId: string) => act(() => chefPlanRequestApi.accept(requestId, mealId)),
    reject: (mealId: string) => act(() => chefPlanRequestApi.reject(requestId, mealId)),
    suggest: (mealId: string, input: ChefSuggestionInput) =>
      act(() => chefPlanRequestApi.suggest(requestId, mealId, input)),
    answerSwap: (suggestionId: string, answer: 'YES' | 'NO') =>
      act(() => chefPlanRequestApi.answerSwap(requestId, suggestionId, answer)),
    pending: isPending,
  };
}
