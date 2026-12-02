/** Currency-aware money formatting (never assumes dollars). */
const formatters = new Map();

function formatterFor(currency) {
  const code = String(currency || 'USD').toUpperCase();
  if (!formatters.has(code)) {
    try {
      formatters.set(code, new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'symbol' }));
    } catch {
      formatters.set(code, null);
    }
  }
  return [code, formatters.get(code)];
}

export function formatMoney(amount, currency) {
  const value = Number.parseFloat(amount);
  const safe = Number.isFinite(value) ? value : 0;
  const [code, formatter] = formatterFor(currency);
  return formatter ? formatter.format(safe) : `${code} ${safe.toFixed(2)}`;
}

/** "+₹1,200.00" for money owed to you, "−₹400.00" for money you owe, "₹0.00" when settled. */
export function formatSignedMoney(amount, currency, tolerance = 0.01) {
  const value = Number.parseFloat(amount) || 0;
  if (value > tolerance) return `+${formatMoney(value, currency)}`;
  if (value < -tolerance) return `−${formatMoney(Math.abs(value), currency)}`;
  return formatMoney(0, currency);
}
