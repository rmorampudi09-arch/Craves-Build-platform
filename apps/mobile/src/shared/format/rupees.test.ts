import {formatPrice} from './rupees';

describe('formatPrice', () => {
  it('groups the Indian way and shows paise only when there are some', () => {
    expect(formatPrice(80)).toBe('₹80');
    expect(formatPrice('1299.00', 'inr')).toBe('₹1,299');
    expect(formatPrice(1234567.5)).toBe('₹12,34,567.50');
    expect(formatPrice(-45.25)).toBe('-₹45.25');
    expect(formatPrice(12, 'USD')).toBe('USD 12');
    expect(formatPrice('abc')).toBe('₹abc');
  });
});
