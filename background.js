// background.js
// Service worker: toolbar badge, session-only activity log, pause shortcut, onboarding.
// Stores only mask TYPES and timestamps, never the values themselves.

const MAX_ACTIVITY = 50;
let queue = Promise.resolve();

// Serialise writes so concurrent mask events cannot overwrite each other.
function enqueue(task) {
  queue = queue.then(task).catch((err) => console.error('[LAPF background]', err));
  return queue;
}

function badgeText(count) {
  return count > 99 ? '99+' : String(count);
}

function recordMask({ types, site }, tabId) {
  return enqueue(async () => {
    const { activity = [], tabCounts = {} } = await chrome.storage.session.get({
      activity: [],
      tabCounts: {},
    });
    const now = Date.now();
    const newEntries = types.map((type) => ({ type, site, at: now }));
    const nextActivity = [...newEntries, ...activity].slice(0, MAX_ACTIVITY);

    if (tabId != null) {
      tabCounts[tabId] = (tabCounts[tabId] || 0) + types.length;
    }
    await chrome.storage.session.set({ activity: nextActivity, tabCounts });

    if (tabId != null) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#059669' });
      await chrome.action.setBadgeText({ tabId, text: badgeText(tabCounts[tabId]) });
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!sender || sender.id !== chrome.runtime.id) return; // reject anything not from this extension
  if (msg && msg.type === 'MASK_EVENT' && Array.isArray(msg.types) && msg.types.length > 0) {
    recordMask(
      { types: msg.types.map(String).slice(0, 50), site: String(msg.site || '') },
      sender.tab ? sender.tab.id : null
    );
  }
});

// ---- Unprotected-tab warning (security review S7) ----
const SUPPORTED_HOSTS = ['claude.ai', 'chatgpt.com', 'gemini.google.com'];

function isSupportedUrl(url) {
  try {
    return SUPPORTED_HOSTS.includes(new URL(url).hostname);
  } catch (_) {
    return false;
  }
}

async function refreshBadge(tabId, unprotected) {
  if (unprotected) {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#b91c1c' });
    await chrome.action.setBadgeText({ tabId, text: '!' });
    await chrome.action.setTitle({
      tabId,
      title: 'HushPrompt — Local AI Privacy Firewall: masking is NOT active on this tab. Reload the page.',
    });
    return;
  }
  const { tabCounts = {} } = await chrome.storage.session.get({ tabCounts: {} });
  const count = tabCounts[tabId] || 0;
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#059669' });
  await chrome.action.setBadgeText({ tabId, text: count > 0 ? badgeText(count) : '' });
  await chrome.action.setTitle({ tabId, title: 'HushPrompt — Local AI Privacy Firewall' });
}

function verifyContentScript(tabId) {
  chrome.tabs.sendMessage(tabId, { type: 'PING' }, (response) => {
    const missing = Boolean(chrome.runtime.lastError) || !response || response.ok !== true;
    refreshBadge(tabId, missing).catch((err) => console.error('[LAPF background]', err));
  });
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete' || !tab.url || !isSupportedUrl(tab.url)) return;
  // Give document_idle content scripts a moment to register before checking.
  setTimeout(() => verifyContentScript(tabId), 2000);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  enqueue(async () => {
    const { tabCounts = {} } = await chrome.storage.session.get({ tabCounts: {} });
    delete tabCounts[tabId];
    await chrome.storage.session.set({ tabCounts });
  });
});

// Team policy: content scripts cannot reliably read chrome.storage.managed, so they ask here.
async function readPolicy() {
  const p = await chrome.storage.managed.get({ lockedTerms: [], lockedRules: [], disablePause: false });
  return {
    lockedTerms: Array.isArray(p.lockedTerms) ? p.lockedTerms : [],
    lockedRules: Array.isArray(p.lockedRules) ? p.lockedRules : [],
    disablePause: p.disablePause === true,
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  if (msg && msg.type === 'GET_POLICY') {
    readPolicy().then(sendResponse).catch(() => sendResponse({ lockedTerms: [], lockedRules: [], disablePause: false }));
    return true; // keep the channel open for the async reply
  }
  return false;
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-pause') return;
  const policy = await readPolicy();
  if (policy.disablePause) return;
  const { enabled = true } = await chrome.storage.local.get({ enabled: true });
  await chrome.storage.local.set({ enabled: !enabled });
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('onboarding/welcome.html') });
  }
});
