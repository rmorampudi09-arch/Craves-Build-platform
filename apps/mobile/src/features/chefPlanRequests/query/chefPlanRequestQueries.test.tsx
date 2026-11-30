import React from 'react';
import {act, create} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {AppApiError} from '../../../core/http/apiError';
import {chefPlanRequestApi} from '../api/chefPlanRequestApi';
import {useCustomPlansConfig} from '../../customPlans/query/customPlanQueries';
import {
  useChefPlanRequestActions,
  useChefPlanRequestQuery,
  useChefPlanRequestsQuery,
} from './chefPlanRequestQueries';

jest.mock('../../../app/store/hooks', () => ({
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({auth: {identity: {id: 'chef-1'}}}),
}));
jest.mock('../../customPlans/query/customPlanQueries', () => ({
  useCustomPlansConfig: jest.fn(),
}));
jest.mock('../api/chefPlanRequestApi', () => ({
  chefPlanRequestApi: {
    list: jest.fn(),
    get: jest.fn(),
    week: jest.fn(),
    accept: jest.fn(),
    reject: jest.fn(),
    suggest: jest.fn(),
    answerSwap: jest.fn(),
  },
}));

const api = chefPlanRequestApi as unknown as Record<string, jest.Mock>;
const gate = (enabled: boolean) =>
  jest.mocked(useCustomPlansConfig).mockReturnValue({enabled, config: null});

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
  await act(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
  });
  return {result, queryClient};
}

beforeEach(() => jest.clearAllMocks());

describe('chef plan request queries', () => {
  it('listIsNotFetchedWhileTheFeatureIsOff', async () => {
    gate(false);
    await renderHook(() => useChefPlanRequestsQuery());
    expect(api.list).not.toHaveBeenCalled();
  });

  it('list is fetched while the feature is on', async () => {
    gate(true);
    api.list.mockResolvedValue([]);
    await renderHook(() => useChefPlanRequestsQuery({poll: true}));
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('aChefRequestIsFetchedByIdEvenBeforeTheConfigAnswers', async () => {
    gate(false);
    api.get.mockResolvedValue({requestId: 'r1'});
    await renderHook(() => useChefPlanRequestQuery('r1'));
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('noChefRequestIsMadeForAMissingRequestId', async () => {
    gate(true);
    await renderHook(() => useChefPlanRequestQuery(undefined));
    await renderHook(() => useChefPlanRequestQuery(''));
    expect(api.get).not.toHaveBeenCalled();
  });

  it('actions invalidate after a failure', async () => {
    gate(true);
    api.accept.mockRejectedValue(new AppApiError('HTTP_409', 'stale', 409));
    const {result, queryClient} = await renderHook(() => useChefPlanRequestActions('r1'));
    const spy = jest.spyOn(queryClient, 'invalidateQueries');
    await act(async () => {
      await result.current.accept('m1').catch(() => undefined);
    });
    expect(spy).toHaveBeenCalledWith({
      queryKey: ['craves', 'v1', 'private', 'chef-plan-requests'],
    });
  });
});
