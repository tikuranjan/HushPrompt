// onboarding/welcome.js
// Shows the welcome page in the same language the popup uses.
import { setActiveLanguage, getEffectiveLanguage, isRtlLanguage, t } from '../src/i18n.js';

async function init() {
  const { uiLang } = await chrome.storage.local.get({ uiLang: 'auto' });
  await setActiveLanguage(uiLang || 'auto');
  const ui = getEffectiveLanguage();
  document.documentElement.lang = ui;
  document.documentElement.dir = isRtlLanguage(ui) ? 'rtl' : 'ltr';
  document.title = t('welcomeTitle');
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const subs = [];
    if (el.dataset.i18nArg) subs.push(t(el.dataset.i18nArg));
    if (el.dataset.i18nLiteral) subs.push(el.dataset.i18nLiteral);
    el.textContent = t(el.dataset.i18n, subs);
  });
}

init();
