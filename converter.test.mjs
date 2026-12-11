import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FALLBACK_RATES_USD,
  PRESET_COMPARISON_AMOUNTS,
  validateAmountInput,
  getCrossRate,
  convertAmount,
  buildComparisonRows,
  addHistoryEntry,
  formatNumber,
  formatExchangeRate,
} from './script.js';
import { CURRENCIES, SUPPORTED_LANGUAGES, TRANSLATIONS } from './translations.js';

test('validateAmountInput accepts valid positive numbers and rejects invalid/negative input', () => {
  assert.deepEqual(validateAmountInput('100'), { valid: true, amount: 100, errorKey: null });
  assert.deepEqual(validateAmountInput('1,250.75'), { valid: true, amount: 1250.75, errorKey: null });
  assert.deepEqual(validateAmountInput('0'), { valid: true, amount: 0, errorKey: null });

  assert.equal(validateAmountInput('').errorKey, 'errorEmptyAmount');
  assert.equal(validateAmountInput('   ').errorKey, 'errorEmptyAmount');
  assert.equal(validateAmountInput('-50').errorKey, 'errorNegativeAmount');
  assert.equal(validateAmountInput('12abc').errorKey, 'errorInvalidNumber');
  assert.equal(validateAmountInput('1.2.3').errorKey, 'errorInvalidNumber');
  assert.equal(validateAmountInput('9999999999999').errorKey, 'errorTooLarge');
});

test('getCrossRate and convertAmount compute accurate direct and cross rates', () => {
  assert.equal(getCrossRate('USD', 'USD', FALLBACK_RATES_USD), 1);
  assert.equal(getCrossRate('INVALID', 'USD', FALLBACK_RATES_USD), null);

  const res = convertAmount(100, 'EUR', 'JPY', FALLBACK_RATES_USD);
  assert.ok(res !== null);
  const expectedRate = FALLBACK_RATES_USD.JPY / FALLBACK_RATES_USD.EUR;
  assert.ok(Math.abs(res.unitRate - expectedRate) < 1e-12);
  assert.ok(Math.abs(res.convertedAmount - 100 * expectedRate) < 1e-9);
  assert.ok(Math.abs(res.inverseRate - 1 / expectedRate) < 1e-12);
});

test('buildComparisonRows generates all 6 preset conversion rows', () => {
  const rows = buildComparisonRows('USD', 'INR', FALLBACK_RATES_USD);
  assert.equal(rows.length, PRESET_COMPARISON_AMOUNTS.length);
  assert.deepEqual(
    rows.map((r) => r.sourceAmount),
    [1, 10, 50, 100, 500, 1000]
  );
  assert.ok(Math.abs(rows[3].targetAmount - 100 * FALLBACK_RATES_USD.INR) < 1e-9);
});

test('addHistoryEntry caps at 10 items and deduplicates consecutive identical conversions', () => {
  let history = [];
  for (let i = 1; i <= 12; i += 1) {
    history = addHistoryEntry(history, {
      id: `id-${i}`,
      amount: i * 10,
      fromCode: 'USD',
      toCode: 'INR',
      convertedAmount: i * 846.5,
      unitRate: 84.65,
      timestamp: 1000 + i,
    });
  }
  assert.equal(history.length, 10);
  assert.equal(history[0].amount, 120);

  // Deduplicate identical consecutive conversion
  history = addHistoryEntry(history, {
    id: 'id-12-dup',
    amount: 120,
    fromCode: 'USD',
    toCode: 'INR',
    convertedAmount: 12 * 846.5,
    unitRate: 84.65,
    timestamp: 9999,
  });
  assert.equal(history.length, 10);
  assert.equal(history[0].id, 'id-12-dup');
});

test('translations and currency catalog are complete across all 5 languages including Arabic RTL', () => {
  assert.ok(CURRENCIES.length >= 20);
  assert.deepEqual(
    SUPPORTED_LANGUAGES.map((l) => l.code),
    ['en', 'hi', 'es', 'fr', 'ar']
  );

  const arMeta = SUPPORTED_LANGUAGES.find((l) => l.code === 'ar');
  assert.equal(arMeta?.dir, 'rtl');

  const baseKeys = Object.keys(TRANSLATIONS.en).filter((k) => k !== 'currencies');
  for (const lang of SUPPORTED_LANGUAGES) {
    const dict = TRANSLATIONS[lang.code];
    assert.ok(dict, `Missing dictionary for ${lang.code}`);
    for (const key of baseKeys) {
      assert.equal(typeof dict[key], 'string', `Missing key "${key}" in ${lang.code}`);
      assert.ok(dict[key].length > 0, `Empty key "${key}" in ${lang.code}`);
    }
    for (const c of CURRENCIES) {
      assert.ok(
        dict.currencies[c.code],
        `Missing currency name "${c.code}" in ${lang.code}`
      );
      assert.ok(
        Number.isFinite(FALLBACK_RATES_USD[c.code]),
        `Missing fallback rate for ${c.code}`
      );
    }
  }
});

test('formatting helpers handle tabular numbers and invalid values gracefully', () => {
  assert.equal(formatNumber(Number.NaN, 2, 'en-US'), '--');
  assert.equal(formatExchangeRate(Number.NaN, 'en-US'), '--');
  assert.equal(formatNumber(1234.5, 2, 'en-US'), '1,234.50');
});
