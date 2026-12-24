import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {billLine, OrderBill} from './OrderBill';

const money = (amount: string) => ({amount, currency: 'INR'});
const bill = {
  total: money('261.99'),
  food: money('200.00'),
  delivery: money('40.00'),
  platformFee: money('8.47'),
  tax: money('13.52'),
};

describe('OrderBill', () => {
  it('says what the total is made of in one line, without the parts that are zero', () => {
    expect(billLine(bill)).toBe('Food ₹200 + delivery ₹40 + fees and taxes ₹21.99');
    expect(billLine({...bill, platformFee: money('0.00')})).toBe('Food ₹200 + delivery ₹40 + taxes ₹13.52');
    expect(billLine({...bill, delivery: money('0'), platformFee: money('0'), tax: money('0')})).toBe('Food ₹200');
    const food = 'Food ₹200 + delivery ₹40 + fees and taxes ₹21.99';
    expect(billLine({...bill, off: {word: 'coupon', label: 'Coupon CRAVES50', saving: money('50.00')}})).toBe(`${food} − coupon ₹50`);
    expect(billLine({...bill, off: {word: 'company', label: 'Acme pays', saving: money('40.00')}})).toBe(`${food} − company ₹40`);
  });

  it('keeps every amount one tap away', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<OrderBill label="To pay" {...bill} off={{word: 'coupon', label: 'Coupon CRAVES50', saving: money('50.00')}} />);
    });
    const texts = () => tree.root.findAllByType(Text).map(node => node.props.children);
    const summary = () => tree.root.find(node => typeof node.props.onPress === 'function');
    expect(texts()).toEqual(['To pay', '₹261.99', 'Food ₹200 + delivery ₹40 + fees and taxes ₹21.99 − coupon ₹50']);
    act(() => summary().props.onPress());
    expect(texts().slice(3)).toEqual([
      'Food', '₹200', 'Delivery', '₹40', 'Platform fee', '₹8.47', 'GST', '₹13.52', 'Coupon CRAVES50', '−₹50',
    ]);
    expect(summary().props.accessibilityState).toEqual({expanded: true});
  });
});
