import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {createPrivateQueryKey} from '../../../app/query/queryKeys';
import {useAppSelector} from '../../../app/store/hooks';
import {
  customPlanApi,
  type CustomPlanConfig,
  type PlanSlot,
} from '../api/customPlanApi';

const DOMAIN = 'customer-custom-plans';
const CONFIG_STALE_MS = 5 * 60_000;
const REQUEST_STALE_MS = 30_000;

// Same private-scope shape as the meal plan queries, so logout and role switches clear it.
export const customPlanQueryPrefix = ['craves', 'v1', 'private', DOMAIN] as const;

export type CustomPlanResource = 'config' | 'mine' | 'request' | 'eligibleChefs';

export function createCustomPlanQueryKey(
  identityId: string,
  resource: CustomPlanResource,
  entityId?: string,
) {
  return createPrivateQueryKey(DOMAIN, {
    userId: identityId,
    role: 'CUSTOMER',
    filters: {resource},
    entityId,
  });
}

export function invalidateCustomPlanQueries(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({queryKey: customPlanQueryPrefix});
}

function useCustomPlanQuery<T>(
  resource: CustomPlanResource,
  entityId: string | null | undefined,
  fetcher: (signal: AbortSignal) => Promise<T>,
  staleTime: number,
  allowed = true,
) {
  const identityId = useAppSelector(state => state.auth.identity?.id ?? null);
  const queryKey =
    allowed && identityId !== null && (entityId === undefined || Boolean(entityId))
      ? createCustomPlanQueryKey(identityId, resource, entityId ?? undefined)
      : null;
  return useQuery({
    queryKey: queryKey ?? ([...customPlanQueryPrefix, 'disabled', resource] as const),
    queryFn: ({signal}) => fetcher(signal),
    enabled: queryKey !== null,
    staleTime,
  });
}

/** Hidden by default: false while loading, on error, on 404 and when the server says off. */
export function useCustomPlansConfig(): {enabled: boolean; config: CustomPlanConfig | null} {
  const query = useCustomPlanQuery(
    'config',
    undefined,
    signal => customPlanApi.getConfig(signal),
    CONFIG_STALE_MS,
  );
  // A later refetch error keeps the last good answer; a first-load error leaves data empty.
  const config = query.data ?? null;
  return {enabled: config?.enabled === true, config};
}

export function useMyPlanRequestsQuery() {
  const {enabled} = useCustomPlansConfig();
  return useCustomPlanQuery(
    'mine',
    undefined,
    signal => customPlanApi.listMine(signal),
    REQUEST_STALE_MS,
    enabled,
  );
}

// By-id reads are not gated on the config: a request exists whatever the switch says now.
export function usePlanRequestQuery(requestId: string | null | undefined) {
  return useCustomPlanQuery(
    'request',
    // A missing id must disable the query: undefined would read as a list-style resource.
    requestId || null,
    signal => customPlanApi.get(requestId as string, signal),
    REQUEST_STALE_MS,
  );
}

export function useEligibleChefsQuery(
  query: {addressId: string; isoDayOfWeek: number; mealSlotCode: PlanSlot} | null,
) {
  const {enabled} = useCustomPlansConfig();
  const entityId = query
    ? `${query.addressId}|${query.isoDayOfWeek}|${query.mealSlotCode}`
    : null;
  return useCustomPlanQuery(
    'eligibleChefs',
    entityId,
    signal => customPlanApi.listEligibleChefs(query!, signal),
    REQUEST_STALE_MS,
    enabled,
  );
}

export function usePlanRequestActions(requestId: string) {
  const queryClient = useQueryClient();
  const {mutateAsync, isPending} = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    // Also after a failure: a 409 means our copy of the request is stale.
    onSettled: () => invalidateCustomPlanQueries(queryClient),
  });
  const act = (run: () => Promise<unknown>) => mutateAsync(run).then(() => undefined);
  return {
    cancel: () => act(() => customPlanApi.cancel(requestId)),
    answerSuggestion: (mealId: string, answer: 'ACCEPT' | 'DECLINE') =>
      act(() => customPlanApi.answerSuggestion(requestId, mealId, answer)),
    replaceChef: (
      mealId: string,
      body: {chefIdentityId: string; menuItemId: string; quantity: number},
    ) => act(() => customPlanApi.replaceChef(requestId, mealId, body)),
    pending: isPending,
  };
}
