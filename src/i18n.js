// src/i18n.js
// Runtime localization helper: supports 'auto' (browser UI via chrome.i18n) plus explicit overrides.

export const SUPPORTED_LANGUAGES = [
  { code: 'auto', label: 'Auto (Browser)' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'pt_BR', label: 'Português (Brasil)' },
  { code: 'it', label: 'Italiano' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'zh_CN', label: '简体中文' },
  { code: 'zh_TW', label: '繁體中文' },
  { code: 'ru', label: 'Русский' },
  { code: 'ar', label: 'العربية' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'vi', label: 'Tiếng Việt' },
];

const VALID_CODES = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));
const catalogCache = new Map();
let activeLang = 'auto';
let activeCatalog = null; // null => delegate to chrome.i18n.getMessage

function formatSubs(message, subs) {
  if (!message) return '';
  const list = Array.isArray(subs) ? subs : (subs !== undefined ? [subs] : []);
  if (list.length === 0) return message;
  return message.replace(/\$(\d+)/g, (_, n) => (list[Number(n) - 1] ?? ''));
}

async function fetchCatalog(code) {
  if (catalogCache.has(code)) return catalogCache.get(code);
  const url = chrome.runtime.getURL(`_locales/${code}/messages.json`);
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} loading locale ${code}`);
  const raw = await resp.json();
  const flat = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v && typeof v.message === 'string') flat[k] = v.message;
  }
  catalogCache.set(code, flat);
  return flat;
}

export async function setActiveLanguage(lang) {
  const normalized = VALID_CODES.has(lang) ? lang : 'auto';
  activeLang = normalized;
  if (normalized === 'auto') {
    activeCatalog = null;
    return 'auto';
  }
  try {
    activeCatalog = await fetchCatalog(normalized);
    return normalized;
  } catch (err) {
    console.warn('[LAPF i18n] Falling back to browser default:', err);
    activeLang = 'auto';
    activeCatalog = null;
    return 'auto';
  }
}

export function getEffectiveLanguage() {
  if (activeLang !== 'auto') return activeLang;
  return (chrome.i18n && chrome.i18n.getUILanguage) ? chrome.i18n.getUILanguage() : 'en';
}

export function isRtlLanguage(lang = getEffectiveLanguage()) {
  return String(lang || '').toLowerCase().startsWith('ar');
}

export function t(key, subs) {
  if (activeCatalog && Object.prototype.hasOwnProperty.call(activeCatalog, key)) {
    return formatSubs(activeCatalog[key], subs);
  }
  if (chrome.i18n && typeof chrome.i18n.getMessage === 'function') {
    return chrome.i18n.getMessage(key, subs) || key;
  }
  return key;
}
