import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {TimedOutPanel} from './TimedOutPanel';
import type {CustomerOrderStatus} from '../domain/customerOrderTypes';

function texts(status: CustomerOrderStatus) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<TimedOutPanel onFindKitchen={jest.fn()} status={status} total="₹229" />);
  });
  const out = tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
  act(() => tree.unmount());
  return out;
}

describe('TimedOutPanel', () => {
  it('refundedSaysTheMoneyIsBack', () => {
    expect(texts('REFUNDED')).toEqual(expect.arrayContaining(['Refunded', '₹229 has gone back to the way you paid.']));
  });

  it('refundFailedSendsTheCustomerToHelp', () => {
    expect(texts('REFUND_FAILED')).toEqual(
      expect.arrayContaining(['Refund needs attention', 'Tap Help and we will sort it out.']),
    );
  });

  it('refundPendingSaysItIsOnItsWay', () => {
    expect(texts('REFUND_PENDING')).toEqual(
      expect.arrayContaining(['Refund in progress', '₹229 is going back to the way you paid.']),
    );
  });
});
