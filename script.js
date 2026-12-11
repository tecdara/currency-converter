/**
 * script.js
 * -----------------------------------------------------------------------------
 * Core conversion engine, live ExchangeRate-API integration with localStorage
 * caching & offline fallback, 5-language localization (including Arabic RTL),
 * theme management, quick comparison table, and conversion history.
 * -----------------------------------------------------------------------------
 */

import { CURRENCIES, SUPPORTED_LANGUAGES, TRANSLATIONS } from './translations.js';

export const PRESET_COMPARISON_AMOUNTS = [1, 10, 50, 100, 500, 1000];
export const MAX_AMOUNT = 1_000_000_000_000;
export const MAX_HISTORY_ITEMS = 10;

const STORAGE_KEYS = {
  THEME: 'meridian_fx_theme',
  LANG: 'meridian_fx_lang',
  HISTORY: 'meridian_fx_history',
  RATES_CACHE: 'meridian_fx_rates_cache',
  PAIR: 'meridian_fx_pair',
};

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const LIVE_API_URL = 'https://open.er-api.com/v6/latest/USD';

/**
 * Offline fallback rates relative to 1 USD.
 * Ensures seamless operation without internet access or if the API is unreachable.
 */
export const FALLBACK_RATES_USD = {
  USD: 1,
  EUR: 0.924,
  INR: 84.65,
  GBP: 0.788,
  JPY: 153.4,
  AUD: 1.542,
  CAD: 1.398,
  CHF: 0.882,
  CNY: 7.24,
  AED: 3.6725,
  SGD: 1.341,
  HKD: 7.78,
  NZD: 1.685,
  SEK: 10.72,
  NOK: 11.04,
  KRW: 1395.0,
  MXN: 20.15,
  BRL: 5.78,
  ZAR: 18.12,
  SAR: 3.75,
  TRY: 34.55,
  THB: 34.45,
  IDR: 15850.0,
  PLN: 4.06,
};

/**
 * Validates raw user amount input.
 * Rejects empty strings, negative values, non-numeric characters, and extreme values.
 */
export function validateAmountInput(rawValue) {
  const trimmed = String(rawValue ?? '').trim().replace(/,/g, '');

  if (trimmed === '') {
    return { valid: false, amount: null, errorKey: 'errorEmptyAmount' };
  }

  if (trimmed.startsWith('-')) {
    return { valid: false, amount: null, errorKey: 'errorNegativeAmount' };
  }

  // Strict decimal pattern: digits with optional single decimal point
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return { valid: false, amount: null, errorKey: 'errorInvalidNumber' };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { valid: false, amount: null, errorKey: 'errorInvalidNumber' };
  }

  if (parsed < 0) {
    return { valid: false, amount: null, errorKey: 'errorNegativeAmount' };
  }

  if (parsed > MAX_AMOUNT) {
    return { valid: false, amount: null, errorKey: 'errorTooLarge' };
  }

  return { valid: true, amount: parsed, errorKey: null };
}

/**
 * Computes the cross-rate from `fromCode` to `toCode` using a USD-based rate map.
 */
export function getCrossRate(fromCode, toCode, ratesMap) {
  if (fromCode === toCode) return 1;
  const fromRate = ratesMap?.[fromCode];
  const toRate = ratesMap?.[toCode];

  if (!Number.isFinite(fromRate) || !Number.isFinite(toRate) || fromRate <= 0 || toRate <= 0) {
    return null;
  }

  return toRate / fromRate;
}

/**
 * Calculates converted amount, unit rate, and inverse rate.
 */
export function convertAmount(amount, fromCode, toCode, ratesMap) {
  const unitRate = getCrossRate(fromCode, toCode, ratesMap);
  if (unitRate === null || !Number.isFinite(amount) || amount < 0) {
    return null;
  }

  const convertedAmount = amount * unitRate;
  const inverseRate = unitRate > 0 ? 1 / unitRate : 0;

  return {
    convertedAmount,
    unitRate,
    inverseRate,
  };
}

/**
 * Generates rows for the Quick Comparison Table across preset amounts.
 */
export function buildComparisonRows(
  fromCode,
  toCode,
  ratesMap,
  presets = PRESET_COMPARISON_AMOUNTS
) {
  const unitRate = getCrossRate(fromCode, toCode, ratesMap);
  if (unitRate === null) return [];

  return presets.map((sourceAmount) => ({
    sourceAmount,
    targetAmount: sourceAmount * unitRate,
  }));
}

/**
 * Prepends a conversion record while avoiding duplicate top entries and keeping max 10 items.
 */
export function addHistoryEntry(historyList, newEntry, maxItems = MAX_HISTORY_ITEMS) {
  const current = Array.isArray(historyList) ? historyList : [];
  const head = current[0];

  if (
    head &&
    head.fromCode === newEntry.fromCode &&
    head.toCode === newEntry.toCode &&
    Number(head.amount) === Number(newEntry.amount)
  ) {
    return [newEntry, ...current.slice(1)].slice(0, maxItems);
  }

  return [newEntry, ...current].slice(0, maxItems);
}

/**
 * Formats a numeric value using locale grouping while keeping Latin digits for tabular clarity.
 */
export function formatNumber(value, decimals = 2, locale = 'en-US') {
  if (!Number.isFinite(value)) return '--';
  try {
    return new Intl.NumberFormat(`${locale}-u-nu-latn`, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value);
  } catch {
    return value.toFixed(decimals);
  }
}

/**
 * Formats an exchange rate with high precision for small cross-rates.
 */
export function formatExchangeRate(rate, locale = 'en-US') {
  if (!Number.isFinite(rate)) return '--';
  const decimals = rate >= 100 ? 2 : rate >= 1 ? 4 : 6;
  return formatNumber(rate, decimals, locale);
}

/* =============================================================================
 * Browser Runtime & DOM Controller
 * ========================================================================== */

function getCurrencyMeta(code) {
  return CURRENCIES.find((c) => c.code === code) || CURRENCIES[0];
}

function getLanguageMeta(langCode) {
  return SUPPORTED_LANGUAGES.find((l) => l.code === langCode) || SUPPORTED_LANGUAGES[0];
}

function safeReadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private browsing errors gracefully
  }
}

function initApp() {
  // Application State
  const savedPair = safeReadJson(STORAGE_KEYS.PAIR, { from: 'USD', to: 'INR' });
  const initialLang = localStorage.getItem(STORAGE_KEYS.LANG);
  const validLang = TRANSLATIONS[initialLang] ? initialLang : 'en';

  const state = {
    lang: validLang,
    theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
    fromCode: CURRENCIES.some((c) => c.code === savedPair?.from) ? savedPair.from : 'USD',
    toCode: CURRENCIES.some((c) => c.code === savedPair?.to) ? savedPair.to : 'INR',
    rawAmount: '100',
    rates: { ...FALLBACK_RATES_USD },
    rateSource: 'loading', // 'loading' | 'live' | 'cached' | 'offline'
    ratesUpdatedAt: null,
    history: safeReadJson(STORAGE_KEYS.HISTORY, []),
    swapRotated: false,
    autoSaveTimer: null,
  };

  // DOM References
  const els = {
    languageSelect: document.getElementById('language-select'),
    themeToggle: document.getElementById('theme-toggle'),
    themeIconMoon: document.getElementById('theme-icon-moon'),
    themeIconSun: document.getElementById('theme-icon-sun'),
    themeToggleLabel: document.getElementById('theme-toggle-label'),
    converterForm: document.getElementById('converter-form'),
    amountInput: document.getElementById('amount-input'),
    amountSymbol: document.getElementById('amount-currency-symbol'),
    amountError: document.getElementById('amount-error'),
    fromSelect: document.getElementById('from-currency'),
    toSelect: document.getElementById('to-currency'),
    swapButton: document.getElementById('swap-button'),
    quickAmtBtns: document.querySelectorAll('.quick-amt-btn'),
    rateStatus: document.getElementById('rate-status'),
    statusIconLive: document.getElementById('status-icon-live'),
    statusIconOffline: document.getElementById('status-icon-offline'),
    rateStatusText: document.getElementById('rate-status-text'),
    networkNotice: document.getElementById('network-notice'),
    networkNoticeText: document.getElementById('network-notice-text'),
    resultSkeleton: document.getElementById('result-loading-skeleton'),
    resultValueDisplay: document.getElementById('result-value-display'),
    convertedAmount: document.getElementById('converted-amount'),
    convertedCode: document.getElementById('converted-code'),
    conversionSummary: document.getElementById('conversion-summary'),
    unitRate: document.getElementById('unit-rate'),
    inverseRate: document.getElementById('inverse-rate'),
    refreshRatesBtn: document.getElementById('refresh-rates-btn'),
    comparisonPairLabel: document.getElementById('comparison-pair-label'),
    colSourceHeader: document.getElementById('col-source-header'),
    colTargetHeader: document.getElementById('col-target-header'),
    comparisonTbody: document.getElementById('comparison-tbody'),
    clearHistoryBtn: document.getElementById('clear-history-btn'),
    historyEmpty: document.getElementById('history-empty'),
    historyList: document.getElementById('history-list'),
  };

  function t() {
    return TRANSLATIONS[state.lang] || TRANSLATIONS.en;
  }

  function applyTheme(themeName) {
    state.theme = themeName === 'dark' ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', state.theme === 'dark');
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, state.theme);
    } catch {
      // Ignore
    }
    updateThemeButtonUI();
  }

  function updateThemeButtonUI() {
    const dict = t();
    const isDark = state.theme === 'dark';
    els.themeToggle.setAttribute('aria-pressed', String(isDark));
    els.themeToggle.setAttribute('aria-label', isDark ? dict.themeToLight : dict.themeToDark);
    els.themeToggleLabel.textContent = isDark ? dict.themeLightShort : dict.themeDarkShort;
    els.themeIconMoon.classList.toggle('hidden', isDark);
    els.themeIconSun.classList.toggle('hidden', !isDark);
  }

  function populateCurrencySelects() {
    const dict = t();
    const renderOptions = (selectEl, selectedCode) => {
      const fragment = document.createDocumentFragment();
      for (const currency of CURRENCIES) {
        const option = document.createElement('option');
        option.value = currency.code;
        const localizedName = dict.currencies[currency.code] || currency.code;
        option.textContent = `${currency.flag} ${currency.code} — ${localizedName}`;
        if (currency.code === selectedCode) {
          option.selected = true;
        }
        fragment.appendChild(option);
      }
      selectEl.replaceChildren(fragment);
    };

    renderOptions(els.fromSelect, state.fromCode);
    renderOptions(els.toSelect, state.toCode);
  }

  function applyLanguage(langCode) {
    state.lang = TRANSLATIONS[langCode] ? langCode : 'en';
    const langMeta = getLanguageMeta(state.lang);
    const dict = t();

    document.documentElement.lang = langMeta.code;
    document.documentElement.dir = langMeta.dir;
    els.languageSelect.value = state.lang;

    try {
      localStorage.setItem(STORAGE_KEYS.LANG, state.lang);
    } catch {
      // Ignore
    }

    // Update all declarative i18n nodes
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n');
      if (key && typeof dict[key] === 'string') {
        node.textContent = dict[key];
      }
    });

    document.querySelectorAll('[data-i18n-aria]').forEach((node) => {
      const key = node.getAttribute('data-i18n-aria');
      if (key && typeof dict[key] === 'string') {
        node.setAttribute('aria-label', dict[key]);
      }
    });

    els.amountInput.placeholder = dict.amountPlaceholder;
    els.swapButton.setAttribute('aria-label', dict.swapAria);
    els.swapButton.setAttribute('title', dict.swapTitle);
    els.languageSelect.setAttribute('aria-label', dict.languageLabel);

    updateThemeButtonUI();
    populateCurrencySelects();
    renderStatus();
    renderConversion();
    renderComparisonTable();
    renderHistory();
  }

  function renderStatus() {
    const dict = t();
    const langMeta = getLanguageMeta(state.lang);

    els.rateStatus.classList.remove('is-offline', 'is-loading');
    els.statusIconLive.classList.add('hidden');
    els.statusIconOffline.classList.add('hidden');

    if (state.rateSource === 'loading') {
      els.rateStatus.classList.add('is-loading');
      els.rateStatusText.textContent = dict.statusLoading;
      els.networkNotice.classList.add('hidden');
      els.resultSkeleton.classList.remove('hidden');
      els.resultValueDisplay.classList.add('hidden');
      return;
    }

    els.resultSkeleton.classList.add('hidden');
    els.resultValueDisplay.classList.remove('hidden');

    const timeText = state.ratesUpdatedAt
      ? new Intl.DateTimeFormat(`${langMeta.locale}-u-nu-latn`, {
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(state.ratesUpdatedAt))
      : '';

    if (state.rateSource === 'live') {
      els.statusIconLive.classList.remove('hidden');
      els.rateStatusText.textContent = timeText
        ? `${dict.statusLive} · ${dict.statusUpdatedAt} ${timeText}`
        : dict.statusLive;
      els.networkNotice.classList.add('hidden');
    } else if (state.rateSource === 'cached') {
      els.statusIconLive.classList.remove('hidden');
      els.rateStatusText.textContent = timeText
        ? `${dict.statusCached} · ${dict.statusUpdatedAt} ${timeText}`
        : dict.statusCached;
      els.networkNotice.classList.add('hidden');
    } else {
      els.rateStatus.classList.add('is-offline');
      els.statusIconOffline.classList.remove('hidden');
      els.rateStatusText.textContent = dict.statusOffline;
      els.networkNoticeText.textContent = dict.errorFetchFallback;
      els.networkNotice.classList.remove('hidden');
    }
  }

  function renderConversion() {
    const dict = t();
    const langMeta = getLanguageMeta(state.lang);
    const fromMeta = getCurrencyMeta(state.fromCode);
    const toMeta = getCurrencyMeta(state.toCode);

    els.amountSymbol.textContent = fromMeta.symbol;
    els.convertedCode.textContent = toMeta.code;

    const validation = validateAmountInput(state.rawAmount);
    if (!validation.valid) {
      els.amountInput.classList.add('has-error');
      els.amountInput.setAttribute('aria-invalid', 'true');
      els.amountError.textContent = dict[validation.errorKey] || dict.errorInvalidNumber;
      els.amountError.classList.remove('hidden');
      els.convertedAmount.textContent = '--';
      els.conversionSummary.textContent = '';
      els.unitRate.textContent = '--';
      els.inverseRate.textContent = '--';
      return null;
    }

    els.amountInput.classList.remove('has-error');
    els.amountInput.removeAttribute('aria-invalid');
    els.amountError.textContent = '';
    els.amountError.classList.add('hidden');

    const result = convertAmount(validation.amount, state.fromCode, state.toCode, state.rates);
    if (!result) return null;

    const formattedSource = formatNumber(validation.amount, fromMeta.decimals, langMeta.locale);
    const formattedConverted = formatNumber(
      result.convertedAmount,
      toMeta.decimals,
      langMeta.locale
    );

    els.convertedAmount.textContent = `${toMeta.symbol} ${formattedConverted}`;
    els.conversionSummary.textContent = `${fromMeta.flag} ${formattedSource} ${fromMeta.code} = ${toMeta.flag} ${formattedConverted} ${toMeta.code}`;
    els.unitRate.textContent = `1 ${fromMeta.code} = ${formatExchangeRate(result.unitRate, langMeta.locale)} ${toMeta.code}`;
    els.inverseRate.textContent = `1 ${toMeta.code} = ${formatExchangeRate(result.inverseRate, langMeta.locale)} ${fromMeta.code}`;

    return {
      amount: validation.amount,
      convertedAmount: result.convertedAmount,
      unitRate: result.unitRate,
    };
  }

  function renderComparisonTable() {
    const dict = t();
    const langMeta = getLanguageMeta(state.lang);
    const fromMeta = getCurrencyMeta(state.fromCode);
    const toMeta = getCurrencyMeta(state.toCode);

    const arrow = langMeta.dir === 'rtl' ? '←' : '→';
    els.comparisonPairLabel.textContent = `${fromMeta.code} ${arrow} ${toMeta.code}`;
    els.colSourceHeader.textContent = `${dict.colSourceAmount} (${fromMeta.code})`;
    els.colTargetHeader.textContent = `${dict.colConvertedAmount} (${toMeta.code})`;

    const rows = buildComparisonRows(state.fromCode, state.toCode, state.rates);
    const fragment = document.createDocumentFragment();

    for (const row of rows) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 2;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'table-row-btn';
      btn.setAttribute(
        'aria-label',
        `${formatNumber(row.sourceAmount, 0, langMeta.locale)} ${fromMeta.code} = ${formatNumber(
          row.targetAmount,
          toMeta.decimals,
          langMeta.locale
        )} ${toMeta.code}`
      );
      btn.addEventListener('click', () => {
        state.rawAmount = String(row.sourceAmount);
        els.amountInput.value = state.rawAmount;
        const computed = renderConversion();
        if (computed) {
          recordConversion(computed);
        }
      });

      const sourceSpan = document.createElement('span');
      sourceSpan.className = 'table-row-source';
      sourceSpan.textContent = `${fromMeta.symbol} ${formatNumber(row.sourceAmount, 0, langMeta.locale)}`;

      const targetSpan = document.createElement('span');
      targetSpan.className = 'table-row-target';
      targetSpan.textContent = `${toMeta.symbol} ${formatNumber(
        row.targetAmount,
        toMeta.decimals,
        langMeta.locale
      )}`;

      btn.append(sourceSpan, targetSpan);
      td.appendChild(btn);
      tr.appendChild(td);
      fragment.appendChild(tr);
    }

    els.comparisonTbody.replaceChildren(fragment);
  }

  function renderHistory() {
    const dict = t();
    const langMeta = getLanguageMeta(state.lang);
    const hasItems = state.history.length > 0;

    els.clearHistoryBtn.disabled = !hasItems;
    els.historyEmpty.classList.toggle('hidden', hasItems);
    els.historyList.classList.toggle('hidden', !hasItems);

    if (!hasItems) {
      els.historyList.replaceChildren();
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const item of state.history) {
      const fromMeta = getCurrencyMeta(item.fromCode);
      const toMeta = getCurrencyMeta(item.toCode);
      const arrow = langMeta.dir === 'rtl' ? '←' : '→';

      const formattedFrom = formatNumber(item.amount, fromMeta.decimals, langMeta.locale);
      const formattedTo = formatNumber(item.convertedAmount, toMeta.decimals, langMeta.locale);

      const timestampStr = new Intl.DateTimeFormat(`${langMeta.locale}-u-nu-latn`, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(item.timestamp));

      const li = document.createElement('li');
      li.className = 'history-item';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'history-restore-btn';
      btn.setAttribute(
        'aria-label',
        `${dict.historyRestoreHint}: ${formattedFrom} ${item.fromCode} ${arrow} ${formattedTo} ${item.toCode}`
      );
      btn.addEventListener('click', () => {
        state.rawAmount = String(item.amount);
        state.fromCode = item.fromCode;
        state.toCode = item.toCode;
        els.amountInput.value = state.rawAmount;
        els.fromSelect.value = state.fromCode;
        els.toSelect.value = state.toCode;
        saveSelectedPair();
        renderConversion();
        renderComparisonTable();
      });

      const mainDiv = document.createElement('div');
      mainDiv.className = 'history-main';

      const convSpan = document.createElement('span');
      convSpan.className = 'history-conversion';
      convSpan.textContent = `${fromMeta.flag} ${formattedFrom} ${item.fromCode} ${arrow} ${toMeta.flag} ${formattedTo} ${item.toCode}`;

      const metaSpan = document.createElement('span');
      metaSpan.className = 'history-meta';
      metaSpan.textContent = `1 ${item.fromCode} = ${formatExchangeRate(item.unitRate, langMeta.locale)} ${item.toCode} · ${timestampStr}`;

      const actionSpan = document.createElement('span');
      actionSpan.className = 'history-restore-label';
      actionSpan.textContent = dict.historyRestoreHint;

      mainDiv.append(convSpan, metaSpan);
      btn.append(mainDiv, actionSpan);
      li.appendChild(btn);
      fragment.appendChild(li);
    }

    els.historyList.replaceChildren(fragment);
  }

  function recordConversion(computed) {
    if (!computed || computed.amount <= 0) return;

    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      amount: computed.amount,
      fromCode: state.fromCode,
      toCode: state.toCode,
      convertedAmount: computed.convertedAmount,
      unitRate: computed.unitRate,
      timestamp: Date.now(),
    };

    state.history = addHistoryEntry(state.history, entry, MAX_HISTORY_ITEMS);
    safeWriteJson(STORAGE_KEYS.HISTORY, state.history);
    renderHistory();
  }

  function scheduleAutoSave(computed) {
    clearTimeout(state.autoSaveTimer);
    if (!computed || computed.amount <= 0) return;
    state.autoSaveTimer = setTimeout(() => {
      recordConversion(computed);
    }, 900);
  }

  function saveSelectedPair() {
    safeWriteJson(STORAGE_KEYS.PAIR, { from: state.fromCode, to: state.toCode });
  }

  async function loadExchangeRates(forceRefresh = false) {
    const cached = safeReadJson(STORAGE_KEYS.RATES_CACHE, null);
    const cacheValid =
      cached &&
      cached.rates &&
      typeof cached.timestamp === 'number' &&
      Date.now() - cached.timestamp < CACHE_TTL_MS;

    if (!forceRefresh && cacheValid) {
      state.rates = { ...FALLBACK_RATES_USD, ...cached.rates };
      state.rateSource = 'cached';
      state.ratesUpdatedAt = cached.timestamp;
      renderStatus();
      renderConversion();
      renderComparisonTable();
      return;
    }

    state.rateSource = 'loading';
    renderStatus();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5500);

    try {
      const response = await fetch(LIVE_API_URL, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      if (!data || data.result !== 'success' || !data.rates) {
        throw new Error('Malformed API payload');
      }

      const mergedRates = { ...FALLBACK_RATES_USD };
      for (const currency of CURRENCIES) {
        const fetched = data.rates[currency.code];
        if (Number.isFinite(fetched) && fetched > 0) {
          mergedRates[currency.code] = fetched;
        }
      }

      const now = Date.now();
      state.rates = mergedRates;
      state.rateSource = 'live';
      state.ratesUpdatedAt = now;
      safeWriteJson(STORAGE_KEYS.RATES_CACHE, { timestamp: now, rates: mergedRates });
    } catch {
      clearTimeout(timeoutId);
      if (cached && cached.rates) {
        state.rates = { ...FALLBACK_RATES_USD, ...cached.rates };
        state.rateSource = 'cached';
        state.ratesUpdatedAt = cached.timestamp;
      } else {
        state.rates = { ...FALLBACK_RATES_USD };
        state.rateSource = 'offline';
        state.ratesUpdatedAt = null;
      }
    }

    renderStatus();
    renderConversion();
    renderComparisonTable();
  }

  // Event Listeners
  els.languageSelect.addEventListener('change', (e) => {
    applyLanguage(e.target.value);
  });

  els.themeToggle.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  els.amountInput.addEventListener('input', (e) => {
    state.rawAmount = e.target.value;
    const computed = renderConversion();
    scheduleAutoSave(computed);
  });

  els.fromSelect.addEventListener('change', (e) => {
    state.fromCode = e.target.value;
    saveSelectedPair();
    const computed = renderConversion();
    renderComparisonTable();
    if (computed) recordConversion(computed);
  });

  els.toSelect.addEventListener('change', (e) => {
    state.toCode = e.target.value;
    saveSelectedPair();
    const computed = renderConversion();
    renderComparisonTable();
    if (computed) recordConversion(computed);
  });

  els.swapButton.addEventListener('click', () => {
    const prevFrom = state.fromCode;
    state.fromCode = state.toCode;
    state.toCode = prevFrom;

    els.fromSelect.value = state.fromCode;
    els.toSelect.value = state.toCode;

    state.swapRotated = !state.swapRotated;
    els.swapButton.classList.toggle('is-rotated', state.swapRotated);

    saveSelectedPair();
    const computed = renderConversion();
    renderComparisonTable();
    if (computed) recordConversion(computed);
  });

  els.quickAmtBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.getAttribute('data-amount');
      if (!val) return;
      state.rawAmount = val;
      els.amountInput.value = val;
      const computed = renderConversion();
      if (computed) recordConversion(computed);
    });
  });

  els.converterForm.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(state.autoSaveTimer);
    const computed = renderConversion();
    if (computed) {
      recordConversion(computed);
    }
  });

  els.refreshRatesBtn.addEventListener('click', () => {
    loadExchangeRates(true);
  });

  els.clearHistoryBtn.addEventListener('click', () => {
    state.history = [];
    safeWriteJson(STORAGE_KEYS.HISTORY, []);
    renderHistory();
  });

  // Network recovery listener
  window.addEventListener('online', () => {
    if (state.rateSource === 'offline') {
      loadExchangeRates(true);
    }
  });

  // Boot Sequence
  applyLanguage(state.lang);
  loadExchangeRates(false);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
}
