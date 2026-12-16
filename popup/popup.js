// popup/popup.js
import { validateRule, detectSecrets } from '../src/detectors.js';
import { t, setActiveLanguage, getEffectiveLanguage, isRtlLanguage, SUPPORTED_LANGUAGES } from '../src/i18n.js';
import { getPlanConfig, getCheckoutUrl, isProPlan } from '../src/license.js';
import { createLicenseApi, LicenseError } from '../src/entitlement.js';
import { RULE_PACKS, normalizeProfiles, buildRedactedBundle } from '../src/pro-packs.js';
import { SessionVault } from '../src/vault.js';
import { validateScanInput, suggestNames, scanText, SCAN_ACCEPT } from '../src/file-scan.js';

const TYPE_KEYS = {
  EMAIL: 'typeEmail', API_TOKEN: 'typeApiToken', AWS_KEY: 'typeAwsKey', PRIVATE_KEY: 'typePrivateKey',
  CONN_STRING: 'typeConnString', JWT: 'typeJwt', BEARER_TOKEN: 'typeBearer', ENV_SECRET: 'typeSecret',
  IPV4: 'typeIp', PHONE: 'typePhone', CUSTOM: 'typeCustom',
};
const typeLabel = (type) => (TYPE_KEYS[type] ? t(TYPE_KEYS[type]) : (type.startsWith('CUSTOM_RULE_') ? type.replace('CUSTOM_RULE_', '') : type));

const languageSelect = document.getElementById('language-select');
SUPPORTED_LANGUAGES.forEach(({ code, label }) => {
  const opt = document.createElement('option');
  opt.value = code;
  opt.textContent = label;
  languageSelect.appendChild(opt);
});

function localizeDom() {
  const ui = getEffectiveLanguage();
  document.documentElement.lang = ui;
  document.documentElement.dir = isRtlLanguage(ui) ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nAria)));
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder)));
}
localizeDom();

// ---------- elements ----------
const toggleEnabled = document.getElementById('toggle-enabled');
const siteBadge = document.getElementById('site-badge');
const statusText = document.getElementById('status-text');
const totalMaskedEl = document.getElementById('total-masked');
const uniqueSecretsEl = document.getElementById('unique-secrets');
const typeBreakdownEl = document.getElementById('type-breakdown');
const customTermsInput = document.getElementById('custom-terms');
const saveTermsBtn = document.getElementById('save-terms');
const saveFeedback = document.getElementById('save-feedback');
const policyNote = document.getElementById('policy-note');
const activityList = document.getElementById('activity-list');
const activityEmpty = document.getElementById('activity-empty');

function flash(el, msg, ms = 2500) {
  el.textContent = msg;
  setTimeout(() => { el.textContent = ''; }, ms);
}

let storedEnabled = true;
let policyDisablePause = false;
let isChatTab = false;

function renderStatus() {
  const effectiveEnabled = policyDisablePause ? true : storedEnabled;
  toggleEnabled.checked = effectiveEnabled;
  if (!isChatTab) {
    statusText.textContent = t('statusNotChat');
    statusText.classList.add('paused');
    return;
  }
  statusText.textContent = effectiveEnabled ? t('statusActive') : t('statusPaused');
  statusText.classList.toggle('paused', !effectiveEnabled);
}

function parseTerms(raw) {
  return [...new Set(
    raw.split(/[\n,]+/).map((x) => x.trim()).filter((x) => x.length >= 2 && x.length <= 200)
  )].slice(0, 500);
}

let lastStats = null;
let lastActivity = [];
let lastPolicy = { lockedTerms: [], lockedRules: [], disablePause: false };

function renderStats(stats) {
  lastStats = stats;
  const s = stats || { totalReplacements: 0, uniqueSecrets: 0, byType: {} };
  totalMaskedEl.textContent = String(s.totalReplacements);
  uniqueSecretsEl.textContent = String(s.uniqueSecrets);
  typeBreakdownEl.textContent = '';
  Object.entries(s.byType || {}).forEach(([type, count]) => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = `${typeLabel(type)}: ${count}`;
    typeBreakdownEl.appendChild(chip);
  });
}

function renderPolicyNotice(policy) {
  lastPolicy = policy;
  const notes = [];
  if (policy.disablePause) {
    policyDisablePause = true;
    toggleEnabled.disabled = true;
    renderStatus();
    notes.push(t('policyPauseOff'));
  }
  const terms = Array.isArray(policy.lockedTerms) ? policy.lockedTerms.length : 0;
  const rules = Array.isArray(policy.lockedRules) ? policy.lockedRules.length : 0;
  if (terms || rules) notes.push(t('policyCounts', [String(terms), String(rules)]));
  if (notes.length) {
    policyNote.textContent = notes.join(' ');
    policyNote.hidden = false;
  } else {
    policyNote.hidden = true;
  }
}

async function applyPopupLanguage(lang) {
  const applied = await setActiveLanguage(lang);
  languageSelect.value = applied;
  localizeDom();
  if (!isChatTab) siteBadge.textContent = t('noChatTab');
  renderStatus();
  if (lastStats) renderStats(lastStats);
  renderActivity(lastActivity);
  renderPolicyNotice(lastPolicy);
  chrome.storage.local.get({ customRules: [] }, (r) => renderRules(r.customRules || []));
}

languageSelect.addEventListener('change', () => {
  const chosen = languageSelect.value;
  chrome.storage.local.set({ uiLang: chosen }, () => {
    applyPopupLanguage(chosen);
  });
});


// ---------- single sun/moon theme button ('dark' | 'light') ----------
const themeToggleBtn = document.getElementById('theme-toggle');

function getSystemPrefersLight() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
}

function resolveEffectiveTheme(mode) {
  if (mode === 'dark' || mode === 'light') return mode;
  return getSystemPrefersLight() ? 'light' : 'dark';
}

function applyTheme(mode) {
  const effective = resolveEffectiveTheme(mode);
  document.documentElement.dataset.theme = effective;
  if (themeToggleBtn) {
    // When currently dark, show sun (☀️) to switch to light; when light, show moon (🌙) to switch to dark.
    const isDark = effective === 'dark';
    themeToggleBtn.textContent = isDark ? '☀️' : '🌙';
    themeToggleBtn.title = isDark ? t('themeToLight') : t('themeToDark');
    themeToggleBtn.setAttribute('aria-label', isDark ? t('themeToLight') : t('themeToDark'));
    themeToggleBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
  }
}

applyTheme('dark');

if (themeToggleBtn) {
  themeToggleBtn.addEventListener('click', () => {
    const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    chrome.storage.local.set({ theme: next }, () => void chrome.runtime.lastError);
  });
}

// Load saved settings
chrome.storage.local.get({ enabled: true, customTerms: [], uiLang: 'auto', theme: 'dark' }, (res) => {
  storedEnabled = Boolean(res.enabled);
  customTermsInput.value = (res.customTerms || []).join(', ');
  applyTheme(res.theme || 'dark');
  applyPopupLanguage(res.uiLang || 'auto');
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.enabled) {
      storedEnabled = Boolean(changes.enabled.newValue);
      renderStatus();
    }
    if (changes.theme) {
      applyTheme(changes.theme.newValue || 'auto');
    }
  }
});

toggleEnabled.addEventListener('change', () => {
  if (policyDisablePause) {
    renderStatus();
    return;
  }
  storedEnabled = toggleEnabled.checked;
  chrome.storage.local.set({ enabled: storedEnabled }, () => renderStatus());
});

saveTermsBtn.addEventListener('click', () => {
  const terms = parseTerms(customTermsInput.value);
  chrome.storage.local.set({ customTerms: terms }, () => {
    chrome.storage.local.get({ customRules: [] }, (r) => syncCurrentProfileData(terms, r.customRules || []));
    flash(saveFeedback, t('savedCount', [String(terms.length)]));
  });
});

// Live session stats for the active tab
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const tab = tabs && tabs[0];
  if (!tab || !tab.id) {
    isChatTab = false;
    siteBadge.textContent = t('noChatTab');
    renderStatus();
    return;
  }
  chrome.tabs.sendMessage(tab.id, { type: 'GET_SESSION_STATS' }, (response) => {
    if (chrome.runtime.lastError || !response) {
      // No protected chat tab here: say so, instead of showing "Active" for a tab that is not protected.
      isChatTab = false;
      siteBadge.textContent = t('noChatTab');
      renderStatus();
      return;
    }
    isChatTab = true;
    storedEnabled = Boolean(response.enabled);
    renderStatus();
    siteBadge.textContent = response.site;
    renderStats(response.stats);
  });
});

// ---------- policy notice (managed storage, set by an administrator) ----------
chrome.storage.managed.get({ lockedTerms: [], lockedRules: [], disablePause: false }, (policy) => {
  renderPolicyNotice(policy);
});

// ---------- recent activity (types and times only) ----------

function renderActivity(entries) {
  lastActivity = entries || [];
  activityList.textContent = '';
  activityEmpty.hidden = entries.length > 0;
  entries.slice(0, 10).forEach((e) => {
    const li = document.createElement('li');
    const mins = Math.max(0, Math.round((Date.now() - e.at) / 60000));
    const when = mins < 1 ? t('justNow') : t('minutesAgo', [String(mins)]);
    li.textContent = `${typeLabel(e.type)} · ${e.site} · ${when}`;
    activityList.appendChild(li);
  });
}

chrome.storage.session.get({ activity: [] }, (res) => renderActivity(res.activity || []));
chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.activity) renderActivity(changes.activity.newValue || []);
});

// ---------- share custom terms ----------
const exportBtn = document.getElementById('export-terms');
const importInput = document.getElementById('import-terms');
const termsFeedback = document.getElementById('terms-feedback');

exportBtn.addEventListener('click', () => {
  chrome.storage.local.get({ customTerms: [] }, (res) => {
    const terms = res.customTerms || [];
    const blob = new Blob([terms.join('\n') + '\n'], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'custom-terms.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    flash(termsFeedback, t('exportedCount', [String(terms.length)]));
  });
});

importInput.addEventListener('change', async () => {
  const file = importInput.files && importInput.files[0];
  importInput.value = '';
  if (!file) return;
  if (file.size > 100 * 1024) return flash(termsFeedback, t('fileTooLarge'));

  const incoming = parseTerms(await file.text());
  chrome.storage.local.get({ customTerms: [] }, (res) => {
    const existing = res.customTerms || [];
    const merged = [...new Set([...existing, ...incoming])].slice(0, 500);
    chrome.storage.local.set({ customTerms: merged }, () => {
      customTermsInput.value = merged.join(', ');
      flash(termsFeedback, t('importedCount', [String(merged.length - existing.length), String(merged.length)]));
    });
  });
});

// ---------- custom detector rules ----------
const ruleName = document.getElementById('rule-name');
const rulePattern = document.getElementById('rule-pattern');
const addRuleBtn = document.getElementById('add-rule');
const ruleFeedback = document.getElementById('rule-feedback');
const ruleList = document.getElementById('rule-list');
const ruleTest = document.getElementById('rule-test');
const ruleTestResult = document.getElementById('rule-test-result');
const MAX_RULES = 50;

function renderRules(rules) {
  ruleList.textContent = '';
  rules.forEach((r, idx) => {
    const li = document.createElement('li');
    li.style.display = 'flex';
    li.style.justifyContent = 'space-between';
    li.style.gap = '8px';
    const label = document.createElement('span');
    label.textContent = `${r.name}: ${r.pattern}`;
    label.style.overflow = 'hidden';
    label.style.textOverflow = 'ellipsis';
    label.style.whiteSpace = 'nowrap';
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = t('removeRule');
    del.className = 'btn-secondary';
    del.setAttribute('aria-label', `${t('removeRule')}: ${r.name}`);
    del.addEventListener('click', () => {
      const next = rules.filter((_, i) => i !== idx);
      chrome.storage.local.set({ customRules: next }, () => renderRules(next));
    });
    li.append(label, del);
    ruleList.appendChild(li);
  });
}

chrome.storage.local.get({ customRules: [] }, (res) => renderRules(res.customRules || []));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.customRules) renderRules(changes.customRules.newValue || []);
});

addRuleBtn.addEventListener('click', () => {
  const candidate = { name: ruleName.value.trim(), pattern: rulePattern.value };
  const check = validateRule(candidate);
  if (!check.ok) return flash(ruleFeedback, ruleErrorText(check));

  chrome.storage.local.get({ customRules: [] }, (res) => {
    const rules = res.customRules || [];
    if (rules.length >= MAX_RULES) return flash(ruleFeedback, t('ruleLimit', [String(MAX_RULES)]));
    if (rules.some((r) => r.name.toLowerCase() === candidate.name.toLowerCase())) {
      return flash(ruleFeedback, t('ruleDuplicate'));
    }
    const next = [...rules, { name: candidate.name, pattern: candidate.pattern }];
    chrome.storage.local.set({ customRules: next }, () => {
      ruleName.value = '';
      rulePattern.value = '';
      renderRules(next);
      flash(ruleFeedback, t('ruleAdded'), 3000);
    });
  });
});

// Local-only tester: shows what a rule would match, with hints, never full values.
ruleTest.addEventListener('input', () => {
  const name = ruleName.value.trim() || 'Test';
  const check = validateRule({ name, pattern: rulePattern.value });
  if (!check.ok) {
    ruleTestResult.textContent = ruleErrorText(check);
    return;
  }
  const matches = detectSecrets(ruleTest.value, [], [check]).filter((m) => m.type === check.type);
  ruleTestResult.textContent = matches.length === 0
    ? t('noMatches')
    : t('wouldMask', [`${matches.length}`, matches.map((m) => m.value.slice(0, 2) + '•••').join(', ')]);
});

// ---------- self-test ----------
const runSelfTestBtn = document.getElementById('run-selftest');
const selfTestResults = document.getElementById('selftest-results');
const selfTestSummary = document.getElementById('selftest-summary');

function renderSelfTest(report) {
  selfTestResults.textContent = '';
  report.checks.forEach((c) => {
    const li = document.createElement('li');
    li.className = c.ok ? 'check-ok' : 'check-fail';
    li.textContent = `${c.ok ? '✔' : '✖'} ${c.name}${c.detail ? ` — ${c.detail}` : ''}`;
    selfTestResults.appendChild(li);
  });
  selfTestSummary.textContent = report.passed
    ? t('selfTestPassed', [report.site])
    : t('selfTestFailed', [report.site]);
}

runSelfTestBtn.addEventListener('click', () => {
  runSelfTestBtn.disabled = true;
  selfTestSummary.textContent = t('running');
  selfTestResults.textContent = '';
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    const finish = () => { runSelfTestBtn.disabled = false; };
    if (!tab || !tab.id) {
      selfTestSummary.textContent = t('noActiveTab');
      return finish();
    }
    chrome.tabs.sendMessage(tab.id, { type: 'RUN_SELF_TEST' }, (response) => {
      finish();
      if (chrome.runtime.lastError || !response) {
        selfTestSummary.textContent = t('selfTestRecover');
        return;
      }
      renderSelfTest(response);
    });
  });
});


// ---------- subscription tier, workspace profiles, rule packs & log scrubber ----------
const planSelect = document.getElementById('plan-select');
const planBadge = document.getElementById('plan-badge');
const planSummary = document.getElementById('plan-summary');
const licenseKeyInput = document.getElementById('license-key');
const activateLicenseBtn = document.getElementById('activate-license');
const subFeedback = document.getElementById('sub-feedback');

const profileSelect = document.getElementById('profile-select');
const newProfileName = document.getElementById('new-profile-name');
const addProfileBtn = document.getElementById('add-profile');
const profileCountBadge = document.getElementById('profile-count-badge');
const profileFeedback = document.getElementById('profile-feedback');

const rulePackSelect = document.getElementById('rule-pack-select');
const applyRulePackBtn = document.getElementById('apply-rule-pack');
const logScrubInput = document.getElementById('log-scrub-input');
const scrubLogBtn = document.getElementById('scrub-log-btn');
const logScrubOutput = document.getElementById('log-scrub-output');
const scrubFeedback = document.getElementById('scrub-feedback');

let currentPlan = 'free';
let workspaceState = { profiles: [{ id: 'default', name: 'Default Workspace', terms: [], rules: [] }], activeProfileId: 'default' };

function renderPlanUi() {
  const cfg = getPlanConfig(currentPlan);
  if (planBadge) planBadge.textContent = `${cfg.label} · ${cfg.priceLabel}`;
  if (planSummary) {
    planSummary.textContent = cfg.id === 'free'
      ? t('planSummaryFree', [String(cfg.maxCustomTerms), String(cfg.maxCustomRules)])
      : t('planSummaryPaid', [cfg.label, cfg.priceLabel, String(cfg.maxCustomTerms), String(cfg.maxCustomRules), String(cfg.maxProfiles)]);
  }
  if (profileCountBadge) {
    profileCountBadge.textContent = `${workspaceState.profiles.length} / ${cfg.maxProfiles}`;
  }
}

function renderProfilesDropdown() {
  if (!profileSelect) return;
  profileSelect.textContent = '';
  workspaceState.profiles.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.id === 'default' ? t('defaultWorkspace') : p.name;
    profileSelect.appendChild(opt);
  });
  profileSelect.value = workspaceState.activeProfileId;
  renderPlanUi();
}

function syncCurrentProfileData(terms, rules) {
  const norm = normalizeProfiles(workspaceState.profiles, workspaceState.activeProfileId);
  workspaceState = norm;
  const idx = workspaceState.profiles.findIndex((p) => p.id === workspaceState.activeProfileId);
  if (idx >= 0) {
    workspaceState.profiles[idx] = {
      ...workspaceState.profiles[idx],
      terms,
      rules,
    };
  }
  chrome.storage.local.set({
    profiles: workspaceState.profiles,
    activeProfileId: workspaceState.activeProfileId,
  }, () => void chrome.runtime.lastError);
}

chrome.storage.local.get({ plan: 'free', profiles: null, activeProfileId: 'default', customTerms: [], customRules: [] }, (res) => {
  currentPlan = res.plan || 'free';
  const baseProfiles = res.profiles || [{
    id: 'default',
    name: 'Default Workspace',
    terms: res.customTerms || [],
    rules: res.customRules || [],
  }];
  workspaceState = normalizeProfiles(baseProfiles, res.activeProfileId || 'default');
  renderProfilesDropdown();
  renderPlanUi();
});

const buyPlanBtn = document.getElementById('buy-plan-btn');
const deactivateLicenseBtn = document.getElementById('deactivate-license');
const licenseApi = createLicenseApi();

const LICENSE_ERROR_KEYS = {
  bad_format: 'licErrBadFormat',
  not_configured: 'licErrNotConfigured',
  network: 'licErrNetwork',
  invalid: 'licErrInvalid',
  server: 'licErrServer',
  rejected: 'licErrRejected',
  wrong_product: 'licErrWrongProduct',
};

function licenseErrorText(err, fallbackKey) {
  const key = err instanceof LicenseError ? LICENSE_ERROR_KEYS[err.code] : null;
  if (!key) return t(fallbackKey);
  return t(key, err.status !== undefined ? [String(err.status)] : []);
}

// Validation errors come back as message keys, with an optional detail value.
function ruleErrorText(check) {
  return t(check.error, check.detail !== undefined ? [check.detail] : []);
}
const pricingLink = document.getElementById('pricing-link');

// The dropdown only chooses which plan to buy. It never changes the plan this browser has.
function buyTarget() {
  return 'lifetime';
}

function updateBuyButtonLabel() {
  const target = buyTarget();
  if (pricingLink) pricingLink.href = getCheckoutUrl(target);
  if (!buyPlanBtn) return;
  buyPlanBtn.textContent = t('buyPlanLabel', [getPlanConfig(target).priceLabel]);
}

if (planSelect) planSelect.addEventListener('change', updateBuyButtonLabel);

if (buyPlanBtn) {
  updateBuyButtonLabel();
  buyPlanBtn.addEventListener('click', () => {
    const targetPlan = buyTarget();
    const url = getCheckoutUrl(targetPlan);
    if (chrome.tabs && typeof chrome.tabs.create === 'function') {
      chrome.tabs.create({ url });
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    if (subFeedback) flash(subFeedback, t('openingCheckout', [getPlanConfig(targetPlan).label]), 3500);
  });
}

function applyPlan(plan) {
  currentPlan = plan;
  renderPlanUi();
  updateBuyButtonLabel();
}

// Ask Polar whether the stored key is still valid. Runs when the popup opens.
async function refreshLicense() {
  try {
    const { entitlement } = await chrome.storage.local.get({ entitlement: null });
    const result = await licenseApi.resolvePlan(entitlement);
    await chrome.storage.local.set({ entitlement: result.entitlement, plan: result.plan });
    applyPlan(result.plan);
    return result;
  } catch (err) {
    console.warn('[HushPrompt] license check failed', err);
    return null;
  }
}

if (activateLicenseBtn) {
  activateLicenseBtn.addEventListener('click', async () => {
    flash(subFeedback, t('checkingKey'), 5000);
    try {
      const entitlement = await licenseApi.activate(licenseKeyInput ? licenseKeyInput.value : '');
      await chrome.storage.local.set({ entitlement, plan: entitlement.plan });
      if (licenseKeyInput) licenseKeyInput.value = '';
      applyPlan(entitlement.plan);
      flash(subFeedback, t('activatedPlan', [getPlanConfig(entitlement.plan).label]));
    } catch (err) {
      const message = licenseErrorText(err, 'activationFailed');
      flash(subFeedback, message, 4000);
    }
  });
}

if (deactivateLicenseBtn) {
  deactivateLicenseBtn.addEventListener('click', async () => {
    const { entitlement } = await chrome.storage.local.get({ entitlement: null });
    if (!entitlement) {
      flash(subFeedback, t('noLicenseActive'));
      return;
    }
    try {
      await licenseApi.deactivate(entitlement);
      await chrome.storage.local.set({ entitlement: null, plan: 'free' });
      applyPlan('free');
      flash(subFeedback, t('deactivatedOk'), 4000);
    } catch (err) {
      const message = licenseErrorText(err, 'deactivateFailed');
      flash(subFeedback, message, 4000);
    }
  });
}

if (addProfileBtn) {
  addProfileBtn.addEventListener('click', () => {
    const cfg = getPlanConfig(currentPlan);
    if (workspaceState.profiles.length >= cfg.maxProfiles) {
      if (profileFeedback) flash(profileFeedback, t('profileLimit', [String(cfg.maxProfiles)]), 3500);
      return;
    }
    const name = (newProfileName ? newProfileName.value : '').trim();
    if (!name) {
      if (profileFeedback) flash(profileFeedback, t('enterProfileName'));
      return;
    }
    const id = `prof_${Date.now().toString(36)}`;
    workspaceState.profiles.push({ id, name: name.slice(0, 40), terms: [], rules: [] });
    workspaceState.activeProfileId = id;
    if (newProfileName) newProfileName.value = '';
    chrome.storage.local.set({
      profiles: workspaceState.profiles,
      activeProfileId: workspaceState.activeProfileId,
      customTerms: [],
      customRules: [],
    }, () => {
      customTermsInput.value = '';
      renderRules([]);
      renderProfilesDropdown();
      if (profileFeedback) flash(profileFeedback, t('profileCreated', [name]));
    });
  });
}

if (profileSelect) {
  profileSelect.addEventListener('change', () => {
    const chosenId = profileSelect.value;
    const found = workspaceState.profiles.find((p) => p.id === chosenId);
    if (!found) return;
    workspaceState.activeProfileId = found.id;
    const nextTerms = found.terms || [];
    const nextRules = found.rules || [];
    chrome.storage.local.set({
      activeProfileId: found.id,
      customTerms: nextTerms,
      customRules: nextRules,
    }, () => {
      customTermsInput.value = nextTerms.join(', ');
      renderRules(nextRules);
      renderPlanUi();
      if (profileFeedback) flash(profileFeedback, t('profileSwitched', [found.name]));
    });
  });
}

if (applyRulePackBtn) {
  applyRulePackBtn.addEventListener('click', () => {
    if (!isProPlan(currentPlan)) {
      if (scrubFeedback) flash(scrubFeedback, t('packNeedsPro'), 3500);
      return;
    }
    const packId = rulePackSelect ? rulePackSelect.value : 'cloud-devops';
    const pack = RULE_PACKS.find((p) => p.id === packId) || RULE_PACKS[0];
    chrome.storage.local.get({ customTerms: [], customRules: [] }, (res) => {
      const mergedTerms = [...new Set([...(res.customTerms || []), ...pack.terms])].slice(0, 500);
      const existingRules = res.customRules || [];
      const mergedRules = [...existingRules];
      for (const r of pack.rules) {
        if (!mergedRules.some((ex) => ex.name.toLowerCase() === r.name.toLowerCase()) && mergedRules.length < 50) {
          mergedRules.push(r);
        }
      }
      chrome.storage.local.set({ customTerms: mergedTerms, customRules: mergedRules }, () => {
        customTermsInput.value = mergedTerms.join(', ');
        renderRules(mergedRules);
        syncCurrentProfileData(mergedTerms, mergedRules);
        if (scrubFeedback) flash(scrubFeedback, t('packApplied', [pack.name]));
      });
    });
  });
}

if (scrubLogBtn) {
  scrubLogBtn.addEventListener('click', async () => {
    if (!isProPlan(currentPlan)) {
      if (scrubFeedback) flash(scrubFeedback, t('scrubNeedsPro'), 3500);
      return;
    }
    const raw = logScrubInput ? logScrubInput.value : '';
    if (!raw.trim()) {
      if (scrubFeedback) flash(scrubFeedback, t('pasteLogFirst'));
      return;
    }
    chrome.storage.local.get({ customTerms: [], customRules: [] }, async (res) => {
      const vault = new SessionVault();
      vault.setCustomTerms(res.customTerms || []);
      vault.setCustomRules(res.customRules || []);
      const bundle = buildRedactedBundle(raw, vault);
      const finalOut = bundle.header + bundle.maskedText;
      if (logScrubOutput) logScrubOutput.value = finalOut;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(finalOut);
        }
      } catch (_) {}
      if (scrubFeedback) flash(scrubFeedback, t('scrubbedCount', [String(bundle.count)]));
    });
  });
}

// ---------- Scan a File (local only) ----------
const scanFileInput = document.getElementById('scan-file');
const scanOutput = document.getElementById('scan-output');
const scanSummary = document.getElementById('scan-summary');
const scanSuggestions = document.getElementById('scan-suggestions');
const scanFeedback = document.getElementById('scan-feedback');

if (scanFileInput) scanFileInput.setAttribute('accept', SCAN_ACCEPT);

function renderSuggestions(list) {
  scanSuggestions.replaceChildren();
  if (list.length === 0) {
    const li = document.createElement('li');
    li.className = 'hint';
    li.textContent = t('noRepeatedNames');
    scanSuggestions.appendChild(li);
    return;
  }
  for (const s of list) {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${s.term} (${s.count}×)`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'link-btn';
    btn.textContent = 'Add';
    btn.addEventListener('click', () => addSuggestedTerm(s.term, btn));
    li.append(label, btn);
    scanSuggestions.appendChild(li);
  }
}

function addSuggestedTerm(term, btn) {
  chrome.storage.local.get({ customTerms: [], customRules: [] }, (res) => {
    const existing = res.customTerms || [];
    const limit = getPlanConfig(currentPlan).maxCustomTerms;
    if (existing.some((e) => e.toLowerCase() === term.toLowerCase())) {
      flash(scanFeedback, t('alreadyInTerms'));
      return;
    }
    if (existing.length >= limit) {
      flash(scanFeedback, t('termLimit', [String(limit)]), 3500);
      return;
    }
    const merged = [...existing, term];
    chrome.storage.local.set({ customTerms: merged }, () => {
      customTermsInput.value = merged.join(', ');
      syncCurrentProfileData(merged, res.customRules || []);
      btn.disabled = true;
      btn.textContent = 'Added';
      flash(scanFeedback, t('termAdded', [term]));
    });
  });
}

const MAX_BATCH_FILES = 10;

if (scanFileInput) {
  scanFileInput.addEventListener('change', async () => {
    const files = Array.from(scanFileInput.files || []);
    scanFileInput.value = ''; // allow scanning the same file again
    if (files.length === 0) return;

    if (files.length > 1 && !isProPlan(currentPlan)) {
      flash(scanFeedback, t('batchNeedsPro'), 3500);
      return;
    }
    if (files.length > MAX_BATCH_FILES) {
      flash(scanFeedback, t('batchMax', [String(MAX_BATCH_FILES)]), 3500);
      return;
    }

    const docs = [];
    for (const file of files) {
      if (file.size > 1024 * 1024) {
        flash(scanFeedback, t('scanFileError', [file.name, t('scanErrTooLarge')]), 3500);
        return;
      }
      const text = await file.text();
      const check = validateScanInput(text, file.size);
      if (!check.ok) {
        flash(scanFeedback, t('scanFileError', [file.name, t(check.error)]), 3500);
        return;
      }
      docs.push({ name: file.name, text });
    }

    chrome.storage.local.get({ customTerms: [], customRules: [] }, (res) => {
      // One vault for every file, so the same value gets the same placeholder across files.
      const vault = new SessionVault();
      vault.setCustomTerms(res.customTerms || []);
      vault.setCustomRules(res.customRules || []);

      let total = 0;
      const byType = {};
      const outputs = [];
      for (const doc of docs) {
        const result = scanText(doc.text, vault);
        total += result.count;
        for (const [type, n] of Object.entries(result.byType)) byType[type] = (byType[type] || 0) + n;
        outputs.push(docs.length > 1 ? `=== ${doc.name} ===\n${result.maskedText}` : result.maskedText);
      }
      scanOutput.value = outputs.join('\n\n');

      const parts = Object.entries(byType).map(([type, n]) => `${typeLabel(type)}: ${n}`);
      const names = docs.map((d) => d.name).join(', ');
      scanSummary.textContent = total === 0
        ? t('noSensitiveFound', [names])
        : t('scanSummary', [String(total), String(docs.length), parts.join(', ') + '.']);

      renderSuggestions(suggestNames(docs.map((d) => d.text).join('\n'), res.customTerms || []));
      flash(scanFeedback, t('scanComplete'));
    });
  });
}

refreshLicense();
