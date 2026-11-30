import React from 'react';
import renderer, {act} from 'react-test-renderer';
import type {ChefOperationalOrder} from '../../chefShell/api/chefOperationalApi';
import {MissedOrderNotice} from './MissedOrderNotice';

const ORDER: ChefOperationalOrder = {
  id: '7f6392a6-0000-4000-8000-000000000000',
  status: 'CHEF_REJECTED',
  chefAcceptance: {
    requestedAt: '2026-12-01T10:00:00Z',
    expiresAt: '2026-12-01T10:05:30Z',
    lastChanceAt: null,
    rejectionCode: 'CHEF_ACCEPTANCE_TIMEOUT',
    clockOffsetMs: 0,
  },
};

function texts(order: ChefOperationalOrder) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<MissedOrderNotice onDismiss={jest.fn()} onOpen={jest.fn()} order={order} />);
  });
  return tree.root.findAllByType('Text' as never).map(t => [t.props.children].flat().join(''));
}

describe('MissedOrderNotice', () => {
  it('noticeNamesTheRealDuration', () => {
    expect(texts(ORDER)).toEqual(
      expect.arrayContaining([
        'You missed order #7F6392A6',
        'There was no answer in 5 minutes 30 seconds. The order was cancelled and the customer was refunded.',
        'See it in Orders',
        'Dismiss',
      ]),
    );
  });

  it('noticeWithoutAStartTimeSaysInTime', () => {
    const order = {...ORDER, chefAcceptance: {...ORDER.chefAcceptance!, requestedAt: null}};
    expect(texts(order)).toContain(
      'There was no answer in time. The order was cancelled and the customer was refunded.',
    );
  });
});
