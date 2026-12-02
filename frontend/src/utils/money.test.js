import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMoney, formatSignedMoney } from './money.js';

test('amounts use their own currency, never a hard-coded dollar sign', () => {
  assert.equal(formatMoney('18000', 'INR'), '₹18,000.00');
  assert.equal(formatMoney(12.5, 'eur'), '€12.50');
  assert.equal(formatMoney('4200.00', 'USD'), '$4,200.00');
  assert.equal(formatMoney('abc', 'INR'), '₹0.00');
  assert.equal(formatMoney(5, 'NOT-A-CODE'), 'NOT-A-CODE 5.00');
});

test('balances carry a clear sign', () => {
  assert.equal(formatSignedMoney('10600', 'INR'), '+₹10,600.00');
  assert.equal(formatSignedMoney(-3200, 'INR'), '−₹3,200.00');
  assert.equal(formatSignedMoney(0.004, 'INR'), '₹0.00');
});
