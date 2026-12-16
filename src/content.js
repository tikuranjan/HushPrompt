// src/content.js
// Prompt interception with a review step, fail-closed sending, streaming DOM restoration, status pill.

import { SessionVault, TOKEN_REGEX } from './vault.js';
import { getActiveAdapter } from './site-adapters.js';
import { detectSecrets } from './detectors.js';
import { t, setActiveLanguage, isRtlLanguage } from './i18n.js';

const adapter = getActiveAdapter();
if (adapter) {
  const vault = new SessionVault();
  let isEnabled = true;
  let rafScheduled = false;
  let toastTimeout = null;
  let review = null; // { editor, rawText, items, ignored:Set, panel }
  let detailsEl = null; // details card element, when open
  // Respect the system's reduced-motion setting: no transitions for users who asked for less motion.
  const REDUCED_MOTION = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false;
  let userTerms = [];
  let userRules = [];
  let policy = { lockedTerms: [], lockedRules: [], disablePause: false };

  // Effective lists = organisation-locked entries + user entries. Users cannot remove locked ones.
  function applyLists() {
    vault.setCustomTerms([...policy.lockedTerms, ...userTerms]);
    vault.setCustomRules([...policy.lockedRules, ...userRules]);
  }

  function effectiveEnabled(stored) {
    return policy.disablePause ? true : Boolean(stored);
  }

  async function syncLanguage(lang) {
    const applied = await setActiveLanguage(lang);
    const dir = isRtlLanguage(applied) ? 'rtl' : 'ltr';
    const pill = document.getElementById('lapf-status-pill');
    if (pill) pill.dir = dir;
    if (detailsEl) detailsEl.dir = dir;
    if (review && review.panel) {
      review.panel.dir = dir;
      renderReview();
    }
    updateStatusPill();
  }

  chrome.runtime.sendMessage({ type: 'GET_POLICY' }, (p) => {
    if (!chrome.runtime.lastError && p) policy = p;
    chrome.storage.local.get({ enabled: true, customTerms: [], customRules: [], uiLang: 'auto' }, (res) => {
      isEnabled = effectiveEnabled(res.enabled);
      userTerms = res.customTerms || [];
      userRules = res.customRules || [];
      applyLists();
      syncLanguage(res.uiLang || 'auto');
    });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.uiLang) {
      syncLanguage(changes.uiLang.newValue || 'auto');
    }
    if (changes.enabled) {
      isEnabled = effectiveEnabled(changes.enabled.newValue);
      updateStatusPill();
    }
    if (changes.customTerms) {
      userTerms = changes.customTerms.newValue || [];
      applyLists();
    }
    if (changes.customRules) {
      userRules = changes.customRules.newValue || [];
      applyLists();
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'GET_SESSION_STATS') {
      sendResponse({ site: adapter.name, enabled: isEnabled, stats: vault.getStats() });
    }
  });

  // ---------- helpers ----------
  function el(tag, styles = {}, text) {
    const node = document.createElement(tag);
    Object.assign(node.style, styles);
    if (text !== undefined) node.textContent = text; // textContent only: prompt text is never parsed as HTML
    return node;
  }

  const TYPE_LABEL_KEYS = {
    PRIVATE_KEY: 'typePrivateKey', CONN_STRING: 'typeConnString', JWT: 'typeJwt', AWS_KEY: 'typeAwsKey',
    API_TOKEN: 'typeApiToken', BEARER_TOKEN: 'typeBearer', ENV_SECRET: 'typeSecret', EMAIL: 'typeEmail',
    IPV4: 'typeIp', PHONE: 'typePhone', CUSTOM: 'typeCustom',
  };
  function labelFor(type) {
    return TYPE_LABEL_KEYS[type] ? t(TYPE_LABEL_KEYS[type]) : type;
  }

  // Shows enough to recognise the item, never the full value.
  // Emails keep their domain (useful to recognise a client) and hide the local part.
  function hintFor(value, type) {
    if (type === 'EMAIL' && value.includes('@')) {
      const at = value.lastIndexOf('@');
      return `${value.slice(0, 1)}•••${value.slice(at)}`;
    }
    const visible = value.slice(0, 2);
    const hidden = Math.min(10, Math.max(3, value.length - 2));
    return `${visible}${'•'.repeat(hidden)}`;
  }

  // Detections the user has not chosen to allow for this tab.
  function findSecrets(text) {
    return vault.detect(text);
  }

  // ---------- status pill (clickable; opens a details card) ----------

  function ensureStatusPill() {
    let pill = document.getElementById('lapf-status-pill');
    if (pill) return pill;
    pill = el('button', {
      position: 'fixed',
      bottom: '14px',
      right: '14px',
      zIndex: '2147483647',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      padding: '5px 10px',
      borderRadius: '999px',
      fontSize: '11px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fontWeight: '600',
      letterSpacing: '0.01em',
      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)',
      cursor: 'pointer',
      userSelect: 'none',
      transition: REDUCED_MOTION ? 'none' : 'all 0.2s ease',
    });
    pill.type = 'button';
    pill.id = 'lapf-status-pill';
    pill.setAttribute('aria-live', 'polite');
    pill.setAttribute('aria-haspopup', 'dialog');
    pill.setAttribute('aria-expanded', 'false');
    pill.addEventListener('click', togglePillDetails);
    document.body.appendChild(pill);
    return pill;
  }

  function paintPill(pill, bg, border, color, text) {
    pill.style.backgroundColor = bg;
    pill.style.border = `1px solid ${border}`;
    pill.style.color = color;
    pill.textContent = text;
  }

  function updateStatusPill(flashMessage = null, tone = 'ok') {
    if (!document.body) return;
    const pill = ensureStatusPill();

    if (flashMessage) {
      if (tone === 'warn') {
        paintPill(pill, 'rgba(127, 29, 29, 0.97)', '#fca5a5', '#fef2f2', `⚠️ ${flashMessage}`);
      } else {
        paintPill(pill, 'rgba(4, 120, 87, 0.98)', '#6ee7b7', '#ecfdf5', `🛡️ ${flashMessage}`);
      }
      clearTimeout(toastTimeout);
      toastTimeout = setTimeout(() => updateStatusPill(null), 3000);
      return;
    }

    if (!isEnabled) {
      paintPill(pill, 'rgba(51, 65, 85, 0.88)', 'rgba(148, 163, 184, 0.4)', '#cbd5e1', `⏸ ${t('pillPaused', [adapter.name])}`);
      pill.title = t('detailsTitle', [adapter.name]);
      refreshDetails();
      return;
    }

    const stats = vault.getStats();
    const label = stats.totalReplacements > 0
      ? `🛡️ ${t('pillMasked', [adapter.name, String(stats.totalReplacements)])}`
      : `🛡️ ${t('pillProtected', [adapter.name])}`;
    paintPill(pill, 'rgba(6, 78, 59, 0.92)', 'rgba(52, 211, 153, 0.45)', '#ecfdf5', label);
    const byType = Object.entries(stats.byType).map(([typ, n]) => `${labelFor(typ)}: ${n}`).join(', ');
    pill.title = t('detailsTitle', [adapter.name]);
    refreshDetails();
  }

  function togglePillDetails(e) {
    e.stopPropagation();
    if (detailsEl) closeDetails(); else openDetails();
  }

  function openDetails() {
    const pill = ensureStatusPill();
    pill.setAttribute('aria-expanded', 'true');
    detailsEl = el('div', {
      position: 'fixed',
      bottom: '52px',
      right: '14px',
      width: '280px',
      maxWidth: 'calc(100vw - 28px)',
      zIndex: '2147483647',
      background: '#0f172a',
      color: '#e2e8f0',
      border: '1px solid #334155',
      borderRadius: '12px',
      boxShadow: '0 12px 32px rgba(0, 0, 0, 0.4)',
      padding: '12px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fontSize: '12px',
    });
    detailsEl.id = 'lapf-details';
    detailsEl.dir = isRtlLanguage() ? 'rtl' : 'ltr';
    detailsEl.setAttribute('role', 'dialog');
    detailsEl.setAttribute('aria-label', t('extName'));
    document.body.appendChild(detailsEl);
    document.addEventListener('click', onOutsideClick, true);
    document.addEventListener('keydown', onDetailsKey, true);
    refreshDetails();
    detailsEl.querySelector('button').focus();
  }

  function closeDetails() {
    if (!detailsEl) return;
    detailsEl.remove();
    detailsEl = null;
    document.removeEventListener('click', onOutsideClick, true);
    document.removeEventListener('keydown', onDetailsKey, true);
    const pill = document.getElementById('lapf-status-pill');
    if (pill) pill.setAttribute('aria-expanded', 'false');
  }

  function onOutsideClick(e) {
    if (!detailsEl) return;
    if (detailsEl.contains(e.target) || e.target.closest?.('#lapf-status-pill')) return;
    closeDetails();
  }

  function onDetailsKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeDetails();
    }
  }

  // Renders the card contents from current state. Only counts and types appear, never values.
  function refreshDetails() {
    if (!detailsEl) return;
    detailsEl.textContent = '';
    const stats = vault.getStats();
    detailsEl.appendChild(el('div', { fontWeight: '700', marginBottom: '6px' }, t('detailsTitle', [adapter.name])));
    detailsEl.appendChild(el('div', { color: '#94a3b8', marginBottom: '8px' },
      t('detailsStatus', [isEnabled ? t('statusActive') : t('statusPaused'), String(stats.totalReplacements), String(stats.uniqueSecrets)])));

    const types = Object.entries(stats.byType);
    if (types.length === 0) {
      detailsEl.appendChild(el('div', { color: '#94a3b8', marginBottom: '8px' }, t('nothingMasked')));
    } else {
      types.forEach(([typ, n]) => {
        detailsEl.appendChild(el('div', { display: 'flex', justifyContent: 'space-between', padding: '2px 0' },
          `${labelFor(typ)}`));
        detailsEl.lastChild.appendChild(el('span', { color: '#94a3b8' }, String(n)));
      });
    }

    const toggle = el('button', { ...BTN, width: '100%', marginTop: '8px' },
      isEnabled ? t('pauseAll') : t('resumeAll'));
    toggle.type = 'button';
    toggle.addEventListener('click', () => {
      const next = !isEnabled;
      chrome.storage.local.set({ enabled: next }, () => void chrome.runtime.lastError);
      isEnabled = next;
      updateStatusPill();
      refreshDetails();
    });
    // Respect the organisation's policy: no pause control when pausing is disabled.
    if (!policy.disablePause) {
      detailsEl.appendChild(toggle);
      detailsEl.appendChild(el('div', { fontSize: '11px', color: '#64748b', marginTop: '8px' },
        t('pauseNote')));
    } else {
      detailsEl.appendChild(el('div', { fontSize: '11px', color: '#64748b', marginTop: '8px' },
        t('policyPauseOff')));
    }
  }

  // ---------- review panel ----------
  const BTN = {
    padding: '6px 10px',
    borderRadius: '8px',
    border: '1px solid #334155',
    background: '#1e293b',
    color: '#e2e8f0',
    fontSize: '12px',
    cursor: 'pointer',
  };
  const BTN_PRIMARY = { ...BTN, background: '#059669', borderColor: '#10b981', color: '#ecfdf5', fontWeight: '600' };

  // Anchor the panel to the prompt box: above it when there is room, otherwise below it.
  // If the prompt box is scrolled out of view, fall back to the bottom-right corner.
  function positionReview() {
    if (!review || !review.panel) return;
    const panel = review.panel;
    const rect = review.editor.getBoundingClientRect();
    const offscreen = rect.bottom < 0 || rect.top > window.innerHeight;
    if (offscreen) {
      panel.style.left = 'auto';
      panel.style.width = '360px';
      panel.style.top = 'auto';
      panel.style.right = '14px';
      panel.style.bottom = '60px';
      return;
    }
    const width = Math.min(Math.max(rect.width, 280), 420, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.width = `${width}px`;
    panel.style.left = `${left}px`;
    const height = panel.getBoundingClientRect().height;
    const above = rect.top - height - 8;
    const top = above >= 8 ? above : Math.min(rect.bottom + 8, window.innerHeight - height - 8);
    panel.style.top = `${Math.max(8, top)}px`;
  }

  const repositionReview = () => positionReview();

  function closeReview() {
    if (review && review.panel) review.panel.remove();
    if (review) {
      document.removeEventListener('keydown', onReviewKey, true);
      window.removeEventListener('scroll', repositionReview, true);
      window.removeEventListener('resize', repositionReview);
      // Return focus to where the user was before the panel opened (normally the prompt box).
      const back = review.returnFocus;
      if (back && typeof back.focus === 'function' && document.contains(back)) back.focus();
    }
    review = null;
  }

  function cancelReview() {
    closeReview();
    updateStatusPill(t('sendCancelled'));
  }

  // Focus stays inside the review panel while it is open: Tab and Shift+Tab cycle its buttons.
  function onReviewKey(e) {
    if (!review) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancelReview();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusables = Array.from(review.panel.querySelectorAll('button')).filter((b) => !b.disabled);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const inside = review.panel.contains(document.activeElement);
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!inside) {
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      first.focus();
    } else {
      const idx = focusables.indexOf(document.activeElement);
      const next = e.shiftKey ? idx - 1 : idx + 1;
      focusables[(next + focusables.length) % focusables.length].focus();
    }
  }

  function openReview(editor, rawText, items) {
    closeReview();
    review = { editor, rawText, items, ignored: new Set(), panel: null, returnFocus: document.activeElement };
    const panel = el('div', {
      position: 'fixed',
      bottom: '60px',
      right: '14px',
      width: '360px',
      maxWidth: 'calc(100vw - 28px)',
      maxHeight: '60vh',
      overflowY: 'auto',
      zIndex: '2147483647',
      background: '#0f172a',
      color: '#e2e8f0',
      border: '1px solid #334155',
      borderRadius: '12px',
      boxShadow: '0 12px 32px rgba(0, 0, 0, 0.4)',
      padding: '12px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fontSize: '13px',
    });
    panel.id = 'lapf-review';
    panel.dir = isRtlLanguage() ? 'rtl' : 'ltr';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', t('reviewTitle'));
    panel.setAttribute('aria-modal', 'false');
    review.panel = panel;
    document.body.appendChild(panel);
    document.addEventListener('keydown', onReviewKey, true);
    window.addEventListener('scroll', repositionReview, true);
    window.addEventListener('resize', repositionReview);
    renderReview();
  }

  function renderReview() {
    if (!review) return;
    const panel = review.panel;
    panel.textContent = '';

    const maskCount = review.items.filter((i) => !review.ignored.has(i.value)).length;

    panel.appendChild(el('div', { fontWeight: '700', marginBottom: '4px' }, t('reviewTitle')));
    panel.appendChild(
      el(
        'div',
        { fontSize: '12px', color: '#94a3b8', marginBottom: '8px' },
        t('reviewCount', [String(review.items.length)])
      )
    );

    review.items.forEach((item) => {
      const ignored = review.ignored.has(item.value);
      const row = el('div', {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        padding: '8px',
        borderRadius: '8px',
        background: ignored ? 'rgba(120, 53, 15, 0.3)' : '#1e293b',
        marginBottom: '6px',
      });

      const info = el('div', { minWidth: '0' });
      info.appendChild(
        el('div', { fontWeight: '600', fontSize: '12px' }, `${labelFor(item.type)} · ${ignored ? t('sentAsIs') : t('willMask')}`)
      );
      info.appendChild(
        el('div', { fontFamily: 'monospace', fontSize: '11px', color: '#94a3b8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, hintFor(item.value, item.type))
      );

      const actions = el('div', { display: 'flex', gap: '4px', flexShrink: '0' });

      const toggle = el('button', BTN, ignored ? t('maskBtn') : t('ignore'));
      toggle.type = 'button';
      // Constant accessible name plus aria-pressed, so screen readers announce the state rather than a changing label.
      toggle.setAttribute('aria-label', `${t('ignore')} ${labelFor(item.type)}`);
      toggle.setAttribute('aria-pressed', ignored ? 'true' : 'false');
      toggle.addEventListener('click', () => {
        if (ignored) review.ignored.delete(item.value);
        else review.ignored.add(item.value);
        renderReview();
      });

      const allow = el('button', BTN, t('allowInTab'));
      allow.type = 'button';
      allow.title = t('allowInTab');
      allow.addEventListener('click', () => {
        vault.allow(item.value);
        review.ignored.delete(item.value);
        review.items = review.items.filter((i) => i.value !== item.value);
        if (review.items.length === 0) {
          sendMasked(); // nothing left to review
        } else {
          renderReview();
        }
      });

      actions.append(toggle, allow);
      row.append(info, actions);
      panel.appendChild(row);
    });

    // Preview of the prompt as it will be sent, placed above the item list.
    const previewText = vault.previewMask(review.rawText, review.ignored);
    const shown = previewText.length > 240 ? `${previewText.slice(0, 240)}…` : previewText;
    const preview = el('div', {
      fontFamily: 'monospace',
      fontSize: '12px',
      background: '#020617',
      border: '1px solid #1e293b',
      borderRadius: '8px',
      padding: '8px',
      marginBottom: '8px',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      maxHeight: '96px',
      overflowY: 'auto',
    });
    preview.appendChild(el('div', { fontSize: '10px', color: '#64748b', marginBottom: '4px', fontFamily: 'inherit' }, t('willBeSentAs')));
    preview.appendChild(document.createTextNode(shown));
    panel.insertBefore(preview, panel.children[2] || null);

    const footer = el('div', { display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '8px' });
    const cancel = el('button', BTN, t('cancel'));
    cancel.type = 'button';
    cancel.addEventListener('click', cancelReview);

    const send = el('button', BTN_PRIMARY, maskCount > 0 ? t('sendMasked', [String(maskCount)]) : t('sendAsShown'));
    send.type = 'button';
    send.addEventListener('click', sendMasked);

    footer.append(cancel, send);
    panel.appendChild(footer);
    panel.appendChild(el('div', { fontSize: '11px', color: '#64748b', marginTop: '8px' }, t('escHint')));

    // Focus the primary action so keyboard users can confirm or cancel quickly.
    positionReview();
    send.focus();
  }

  // ---------- send gate ----------
  const MAX_SCAN_CHARS = 200000; // bounds regex work; larger prompts are held, never sent unscanned
  function holdSend(event, warning) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (warning) {
      closeReview();
      updateStatusPill(warning, 'warn');
    }
  }

  // Re-dispatch the send. Synthetic events are ignored by our listeners (isTrusted is false),
  // so this path does not loop back into the gate.
  function triggerSend(editor) {
    const btn = document.querySelector(adapter.sendButtonSelector);
    if (btn && !btn.disabled) {
      btn.click();
      return;
    }
    editor.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true })
    );
  }

  function gateSend(event) {
    try {
      const editor = document.querySelector(adapter.editorSelector);
      if (!editor) {
        holdSend(event, t('warnNoBox'));
        return;
      }
      const rawText = adapter.readEditorText(editor) || '';
      if (!rawText.trim()) return;
      if (rawText.length > MAX_SCAN_CHARS) {
        holdSend(event, t('warnTooLong'));
        return;
      }

      const items = findSecrets(rawText);
      if (items.length === 0) return;

      holdSend(event);
      openReview(editor, rawText, items);
    } catch (err) {
      console.error('[HushPrompt — Local AI Privacy Firewall] Gate failed; send blocked.', err);
      holdSend(event, t('warnUnverified'));
    }
  }

  // Sends mask TYPES only (e.g. "EMAIL") to the background worker. Never values.
  function notifyMasked(types) {
    if (!types.length) return;
    try {
      chrome.runtime.sendMessage({ type: 'MASK_EVENT', types, site: adapter.name }, () => void chrome.runtime.lastError);
    } catch (_) {
      // Extension context can be invalidated after an update; masking itself is unaffected.
    }
  }

  function sendMasked() {
    if (!review) return;
    const { editor, rawText, ignored, items } = review;
    try {
      const { maskedText, count } = vault.mask(rawText, ignored);
      if (maskedText !== rawText) adapter.writeEditorText(editor, maskedText);

      // Verify the editor now, not what we intended to write.
      const after = adapter.readEditorText(editor) || '';
      const remaining = findSecrets(after).filter((m) => !ignored.has(m.value));

      closeReview();
      if (remaining.length > 0) {
        updateStatusPill(t('warnUnverified'), 'warn');
        return;
      }
      if (count > 0) {
        updateStatusPill();
        notifyMasked(items.filter((i) => !ignored.has(i.value)).map((i) => i.type));
      }
      requestAnimationFrame(() => triggerSend(editor));
    } catch (err) {
      console.error('[HushPrompt — Local AI Privacy Firewall] Masking failed; send blocked.', err);
      closeReview();
      updateStatusPill(t('warnUnverified'), 'warn');
    }
  }

  // Fail-closed fallback: if the site changed its prompt-box markup, an Enter in a non-empty
  // editable element is held instead of being sent unscanned.
  function isUnrecognisedEditable(target) {
    if (!target) return false;
    const editable = target.isContentEditable || target.tagName === 'TEXTAREA';
    const hasText = ((target.value !== undefined ? target.value : target.textContent) || '').trim() !== '';
    return editable && hasText;
  }

  // Matches the configured send button, or any button whose label says send/submit,
  // so a renamed or restructured button still goes through the gate.
  // Buttons that add content or change settings rather than send. Clicks on these are not gated.
  const NON_SEND_HINT = /attach|upload|file|voice|mic|dictat|model|tool|setting|emoji|format|camera|image/i;

  function findSendButton(target) {
    const btn = target && target.closest ? target.closest('button, [role="button"]') : null;
    if (!btn) return null;
    // Never gate the extension's own controls (review panel, details card, status pill).
    if (btn.closest('#lapf-review, #lapf-details, #lapf-status-pill')) return null;
    if (btn.matches(adapter.sendButtonSelector)) return btn;
    const hint = [btn.getAttribute('aria-label'), btn.getAttribute('data-testid'), btn.getAttribute('title')].join(' ');
    if (/send|submit/i.test(hint)) return btn;
    if (NON_SEND_HINT.test(hint)) return null;
    // Neutral label (for example "Go"): gate it when it sits in the same composer as the prompt box.
    const editor = document.querySelector(adapter.editorSelector);
    if (!editor) return null;
    // Walk up at most 5 ancestors from the prompt box; a button inside that subtree is part of the composer.
    let ancestor = editor.parentElement;
    for (let depth = 0; ancestor && ancestor !== document.body && depth < 5; depth++, ancestor = ancestor.parentElement) {
      if (ancestor.contains(btn)) return btn;
    }
    return null;
  }

  document.addEventListener(
    'keydown',
    (e) => {
      if (!isEnabled || !e.isTrusted) return;
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const editor = e.target && e.target.closest ? e.target.closest(adapter.editorSelector) : null;
      if (editor) {
        gateSend(e);
      } else if (isUnrecognisedEditable(e.target)) {
        holdSend(e, t('warnNotRecognised'));
      }
    },
    true
  );

  document.addEventListener(
    'click',
    (e) => {
      if (!isEnabled || !e.isTrusted) return;
      if (!findSendButton(e.target)) return;
      gateSend(e);
    },
    true
  );

  // ---------- streaming-safe restoration ----------
  function unmaskBlockAcrossTextNodes(blockEl) {
    const fullText = blockEl.textContent || '';
    if (!vault.hasCompleteToken(fullText)) return;
    if (vault.hasPartialTokenAtEnd(fullText)) return;

    const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let cumulative = 0;
    let node;
    while ((node = walker.nextNode())) {
      const len = node.nodeValue.length;
      if (len > 0) {
        textNodes.push({ node, start: cumulative, end: cumulative + len });
        cumulative += len;
      }
    }
    if (textNodes.length === 0) return;

    const matches = [];
    TOKEN_REGEX.lastIndex = 0;
    let m;
    while ((m = TOKEN_REGEX.exec(fullText)) !== null) {
      const raw = vault.tokenToRaw.get(m[0]);
      if (raw !== undefined) matches.push({ start: m.index, end: m.index + m[0].length, raw });
    }
    if (matches.length === 0) return;

    for (let i = matches.length - 1; i >= 0; i--) {
      const { start, end, raw } = matches[i];
      for (let j = textNodes.length - 1; j >= 0; j--) {
        const entry = textNodes[j];
        if (entry.end <= start || entry.start >= end) continue;

        const localStart = Math.max(0, start - entry.start);
        const localEnd = Math.min(entry.end - entry.start, end - entry.start);
        const currentVal = entry.node.nodeValue;

        if (start >= entry.start && end <= entry.end) {
          entry.node.nodeValue = currentVal.slice(0, localStart) + raw + currentVal.slice(localEnd);
        } else if (start >= entry.start) {
          entry.node.nodeValue = currentVal.slice(0, localStart) + raw;
        } else {
          entry.node.nodeValue = currentVal.slice(0, localStart) + currentVal.slice(localEnd);
        }
      }
    }
  }

  function restoreVisibleTokens() {
    rafScheduled = false;
    if (vault.tokenToRaw.size === 0) return;
    // Assistant messages only. If a selector goes stale, placeholders stay visible (fails safe).
    const containers = document.querySelectorAll(adapter.responseContainerSelector);
    containers.forEach((container) => {
      container.querySelectorAll('p, li, pre, td, th, blockquote, h1, h2, h3, h4').forEach((block) =>
        unmaskBlockAcrossTextNodes(block)
      );
    });
  }

  const observer = new MutationObserver(() => {
    if (vault.tokenToRaw.size === 0 || rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(restoreVisibleTokens);
  });

  // ---------- self-test (popup "Run self-test") ----------
  // Uses synthetic canary values only. Never clicks Send and never makes a network request.
  // It only runs when the prompt box is empty, and it clears the box when done.
  const CANARY_KEY = 'sk-proj-testCanary998877665544332211';
  const CANARY_EMAIL = 'canary.tester@example.test';

  function runSelfTest() {
    const checks = [];
    const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

    const text = `key ${CANARY_KEY} contact ${CANARY_EMAIL}`;

    // Detection and masking, using a throwaway vault so the real session stays untouched
    const probe = new SessionVault();
    const detected = detectSecrets(text, []).map((m) => m.type);
    add('Detects canary API key and email', detected.includes('API_TOKEN') && detected.includes('EMAIL'));

    const { maskedText, count } = probe.mask(text);
    add('Masks both canaries', count === 2 && !maskedText.includes(CANARY_KEY) && !maskedText.includes(CANARY_EMAIL));

    const editor = document.querySelector(adapter.editorSelector);
    add('Prompt box found', Boolean(editor), editor ? '' : `selector: ${adapter.editorSelector}`);
    add('Send button found', Boolean(document.querySelector(adapter.sendButtonSelector)));

    if (editor) {
      const existing = adapter.readEditorText(editor) || '';
      if (existing.trim()) {
        add('Prompt box is empty', false, 'Clear the prompt box, then run the self-test again.');
      } else {
        try {
          adapter.writeEditorText(editor, text);
          const written = adapter.readEditorText(editor) || '';
          add('Canary text reached the prompt box', written.includes(CANARY_KEY) && written.includes(CANARY_EMAIL));

          const gated = findSecrets(written);
          add('Gate flags canary in the prompt box', gated.length >= 2);

          const masked = probe.mask(written).maskedText;
          adapter.writeEditorText(editor, masked);
          const after = adapter.readEditorText(editor) || '';
          add(
            'Masked text written back to the prompt box',
            !after.includes(CANARY_KEY) && !after.includes(CANARY_EMAIL) && /\[\[MASK_/.test(after),
            after.includes(CANARY_KEY) ? 'Raw key still present after masking.' : ''
          );
        } catch (err) {
          add('Prompt box write succeeded', false, String(err && err.message ? err.message : err));
        } finally {
          adapter.writeEditorText(editor, '');
          const cleared = (adapter.readEditorText(editor) || '').trim() === '';
          add('Prompt box cleared after test', cleared, cleared ? '' : 'Clear the prompt box manually.');
        }
      }
    }

    return { site: adapter.name, checks, passed: checks.every((c) => c.ok) };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'RUN_SELF_TEST') {
      try {
        sendResponse(runSelfTest());
      } catch (err) {
        sendResponse({ site: adapter.name, checks: [{ name: 'Self-test crashed', ok: false, detail: String(err) }], passed: false });
      }
    }
  });

  // Health check from the background worker: proves this script is running on the tab.
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'PING' && sender && sender.id === chrome.runtime.id) {
      sendResponse({ ok: true, site: adapter.name });
    }
  });

  if (document.body) {
    ensureStatusPill();
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
}
