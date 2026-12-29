/** Groups whole-rupee digits the Indian way: `1481481` becomes `14,81,481`. */
export function groupIndian(digits: string): string {
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  return rest ? `${rest.replace(/\B(?=(\d{2})+$)/g, ',')},${last3}` : last3;
}

/** The one price format of the customer side: `₹1,299`, or `₹1,299.50` when there are paise. */
export function formatPrice(amount: number | string, currency = 'INR'): string {
  const code = currency.trim().toUpperCase();
  const prefix = code === 'INR' ? '₹' : `${code} `;
  const value = Number(amount);
  if (!Number.isFinite(value)) {
    return `${prefix}${amount}`;
  }
  const [whole, paise] = Math.abs(value).toFixed(2).split('.');
  return `${value < 0 ? '-' : ''}${prefix}${groupIndian(whole)}${paise === '00' ? '' : `.${paise}`}`;
}
