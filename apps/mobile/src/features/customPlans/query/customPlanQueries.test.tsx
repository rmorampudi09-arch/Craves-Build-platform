import React from 'react';
import {act, create} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {AppApiError} from '../../../core/http/apiError';
import {customPlanApi} from '../api/customPlanApi';
import {
  useCustomPlansConfig,
  useMyPlanRequestsQuery,
  usePlanRequestActions,
  usePlanRequestQuery,
} from './customPlanQueries';

jest.mock('../../../app/store/hooks', () => ({
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({auth: {identity: {id: 'customer-1'}}}),
}));
jest.mock('../api/customPlanApi', () => ({
  customPlanApi: {
    getConfig: jest.fn(),
    listMine: jest.fn(),
    get: jest.fn(),
    listEligibleChefs: jest.fn(),
    cancel: jest.fn(),
    answerSuggestion: jest.fn(),
    replaceChef: jest.fn(),
  },
}));

const api = customPlanApi as unknown as Record<string, jest.Mock>;
const config = (enabled: boolean) => ({
  enabled,
  chefAnswerHours: 24,
  customerAnswerHours: 24,
  payHours: 24,
});

async function settle() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 10));
    });
  }
}

async function renderHook<T>(hook: () => T) {
  const queryClient = new QueryClient({
    defaultOptions: {queries: {retry: false, gcTime: Infinity}},
  });
  const result: {current: T} = {current: undefined as T};
  function Probe() {
    result.current = hook();
    return null;
  }
  await act(async () => {
    create(
      <QueryClientProvider client={queryClient}>
        <Probe />
      </QueryClientProvider>,
    );
  });
  await settle();
  return {result, queryClient};
}

beforeEach(() => jest.clearAllMocks());

describe('custom plan queries', () => {
  it('configErrorMeansOff', async () => {
    api.getConfig.mockRejectedValue(new AppApiError('HTTP_500', 'boom', 500));
    const {result} = await renderHook(() => useCustomPlansConfig());
    expect(result.current).toEqual({enabled: false, config: null});
  });

  it('config on', async () => {
    api.getConfig.mockResolvedValue(config(true));
    const {result} = await renderHook(() => useCustomPlansConfig());
    expect(result.current.enabled).toBe(true);
  });

  it('mineIsNotFetchedWhileTheFeatureIsOff', async () => {
    api.getConfig.mockResolvedValue(config(false));
    await renderHook(() => useMyPlanRequestsQuery());
    expect(api.listMine).not.toHaveBeenCalled();
  });

  it('mine is fetched while the feature is on', async () => {
    api.getConfig.mockResolvedValue(config(true));
    api.listMine.mockResolvedValue([]);
    await renderHook(() => useMyPlanRequestsQuery());
    expect(api.listMine).toHaveBeenCalledTimes(1);
  });

  it('aFailedRefetchKeepsTheLastGoodConfig', async () => {
    api.getConfig.mockResolvedValueOnce(config(true));
    const {result, queryClient} = await renderHook(() => useCustomPlansConfig());
    expect(result.current.enabled).toBe(true);
    api.getConfig.mockRejectedValue(new AppApiError('HTTP_500', 'boom', 500));
    await act(async () => {
      await queryClient.refetchQueries({queryKey: ['craves', 'v1', 'private']});
    });
    await settle();
    expect(result.current.enabled).toBe(true);
  });

  it('aRequestIsFetchedByIdEvenBeforeTheConfigAnswers', async () => {
    api.getConfig.mockReturnValue(new Promise(() => undefined));
    api.get.mockResolvedValue({id: 'r1'});
    await renderHook(() => usePlanRequestQuery('r1'));
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('noRequestIsMadeForAMissingRequestId', async () => {
    await renderHook(() => usePlanRequestQuery(undefined));
    await renderHook(() => usePlanRequestQuery(''));
    expect(api.get).not.toHaveBeenCalled();
  });

  it('actionsInvalidateAfterAFailure', async () => {
    api.cancel.mockRejectedValue(new AppApiError('HTTP_409', 'stale', 409));
    const {result, queryClient} = await renderHook(() => usePlanRequestActions('r1'));
    const spy = jest.spyOn(queryClient, 'invalidateQueries');
    await act(async () => {
      await result.current.cancel().catch(() => undefined);
    });
    expect(spy).toHaveBeenCalledWith({
      queryKey: ['craves', 'v1', 'private', 'customer-custom-plans'],
    });
  });
});
