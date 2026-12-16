"""
Popup checks in real Chromium. The popup is served over local HTTP and the chrome.* APIs are
stubbed, so these tests cover popup logic (validation, storage writes, status, self-test messaging).
Start the server first: python3 -m http.server 8765 (run from the extension root).
"""
import sys
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8765"
import json as _json, os as _os
_EN = _json.load(open(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "..", "..", "_locales", "en", "messages.json"), encoding="utf-8"))
_I18N_JS = "window.__MSG = " + _json.dumps({k: v["message"] for k, v in _EN.items()}) + ";\n" + r"""
const __i18n = { getUILanguage() { return 'en'; }, getMessage(key, subs) {
  const m = window.__MSG[key]; if (!m) return '';
  const list = Array.isArray(subs) ? subs : (subs !== undefined ? [subs] : []);
  return m.replace(/\$(\d+)/g, (_, n) => (list[Number(n) - 1] ?? ''));
} };
"""
STUB = _I18N_JS + r"""
(() => {
  const store = { local: {}, session: {}, managed: {} };
  const calls = [];
  window.__calls = calls;
  const params = new URLSearchParams(location.search);
  window.__tabResponse = { mode: params.get('tab') || 'none' };   // 'ok' => a chat tab with the content script
  window.__managed = JSON.parse(params.get('managed') || '{}');
  const cbk = (cb, ...args) => { if (cb) setTimeout(() => cb(...args), 0); };
  const area = (name, store_) => ({
    get(defaults, cb) {
      const out = {};
      for (const k of Object.keys(defaults || {})) out[k] = (k in store_) ? store_[k] : defaults[k];
      cbk(cb, out); return Promise.resolve(out);
    },
    set(obj, cb) { Object.assign(store_, obj); calls.push({ area: name, obj: JSON.parse(JSON.stringify(obj)) }); cbk(cb); return Promise.resolve(); },
    onChanged: { addListener() {} },
  });
  window.chrome = {
    i18n: __i18n,
    runtime: { id: 'test', lastError: undefined, getURL(p) { return '/' + p.replace(/^\//, ''); }, sendMessage(m, cb) { cbk(cb, null); } },
    storage: {
      local: area('local', store.local),
      session: area('session', store.session),
      managed: { get(defaults, cb) { const out = Object.assign({}, defaults, window.__managed); cbk(cb, out); return Promise.resolve(out); } },
      onChanged: { addListener() {} },
    },
    tabs: {
      query(q, cb) { cbk(cb, [{ id: 1, url: 'https://claude.ai/chat/x' }]); },
      sendMessage(tabId, msg, cb) {
        if (window.__tabResponse.mode === 'none') {
          window.chrome.runtime.lastError = { message: 'Could not establish connection.' };
          cbk(cb, undefined);
          setTimeout(() => { window.chrome.runtime.lastError = undefined; }, 5);
        } else if (msg.type === 'RUN_SELF_TEST') {
          cbk(cb, { site: 'Claude', passed: true, checks: [{ name: 'Detects canary API key and email', ok: true, detail: '' }] });
        } else {
          cbk(cb, { site: 'Claude', enabled: true, stats: { totalReplacements: 0, uniqueSecrets: 0, byType: {} } });
        }
      },
    },
  };
})();
"""

results = []
def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or not detail else f"  [{detail}]"))

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chromium", headless=False)
    page = browser.new_page(viewport={"width": 360, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(STUB)
    page.goto(f"{BASE}/popup/popup.html")
    page.wait_for_timeout(600)

    # 1. Status on a non-chat tab
    check("no-tab status says Not on a chat site", "Not on a chat site" in page.inner_text("#status-text"), page.inner_text("#status-text"))
    check("site badge says no chat tab open", "No chat tab open" in page.inner_text("#site-badge"))
    check("heading uses product name", page.inner_text("h1") == "HushPrompt — Local AI Privacy Firewall")

    # 2. Custom rule validation
    page.fill("#rule-name", "Nested"); page.fill("#rule-pattern", "(a+)+")
    page.click("#add-rule"); page.wait_for_timeout(100)
    check("nested-repeat rule rejected", "Rule not saved" in page.inner_text("#rule-feedback"), page.inner_text("#rule-feedback"))

    page.fill("#rule-name", "Ticket ID"); page.fill("#rule-pattern", r"INT-\d{6}")
    page.click("#add-rule"); page.wait_for_timeout(200)
    saved = [c for c in page.evaluate("window.__calls") if c["area"] == "local" and "customRules" in c["obj"]]
    check("valid rule saved to storage", saved and saved[-1]["obj"]["customRules"][-1] == {"name": "Ticket ID", "pattern": r"INT-\d{6}"}, str(saved[-1:] if saved else saved))
    page.wait_for_timeout(100)
    check("rule appears in the list", "Ticket ID" in page.inner_text("#rule-list"))

    # 3. Rule tester
    page.fill("#rule-name", "Ticket ID"); page.fill("#rule-pattern", r"INT-\d{6}")
    page.fill("#rule-test", "escalate INT-123456 and INT-654321 today")
    page.wait_for_timeout(100)
    check("tester reports matches", page.inner_text("#rule-test-result").startswith("Would mask 2"), page.inner_text("#rule-test-result"))
    check("tester never prints full values", "INT-123456" not in page.inner_text("#rule-test-result"))

    # 4. Terms: single characters are dropped, duplicates merged
    page.fill("#custom-terms", "a, Acme, Acme, Project Titan")
    page.click("#save-terms"); page.wait_for_timeout(150)
    terms = [c for c in page.evaluate("window.__calls") if c["area"] == "local" and "customTerms" in c["obj"]]
    check("terms normalised on save", terms and terms[-1]["obj"]["customTerms"] == ["Acme", "Project Titan"], str(terms[-1:] if terms else terms))

    # 5. Export writes the saved terms
    page.click("#export-terms"); page.wait_for_timeout(150)
    check("export reports the number of terms saved", "Exported 2" in page.inner_text("#terms-feedback"), page.inner_text("#terms-feedback"))

    # 6. Self-test on a non-chat tab fails with guidance (no crash)
    page.click("#run-selftest"); page.wait_for_timeout(200)
    check("self-test explains how to recover on a non-chat tab", "Open a supported chat" in page.inner_text("#selftest-summary"), page.inner_text("#selftest-summary"))

    # 7. Chat tab present: status reflects the content script
    page.goto(f"{BASE}/popup/popup.html?tab=ok"); page.wait_for_timeout(600)
    check("chat tab shows site name", page.inner_text("#site-badge") == "Claude", page.inner_text("#site-badge"))
    page.click("#run-selftest"); page.wait_for_timeout(200)
    check("self-test renders results on a chat tab", "Detects canary API key and email" in page.inner_text("#selftest-results") and "All checks passed" in page.inner_text("#selftest-summary"))

    # 8. Team policy: disablePause locks the switch and shows the notice
    managed = '{"lockedTerms":["Acme Holdings"],"lockedRules":[],"disablePause":true}'
    page.goto(f"{BASE}/popup/popup.html?tab=ok&managed=" + __import__('urllib.parse').parse.quote(managed)); page.wait_for_timeout(600)
    check("policy disables the pause switch", page.is_disabled("#toggle-enabled"))
    check("policy notice shown", "organisation" in page.inner_text("#policy-note").lower(), page.inner_text("#policy-note"))

    # 9. In-app language switcher updates UI & RTL immediately
    page.select_option("#language-select", "de"); page.wait_for_timeout(300)
    check("language switcher updates popup to German", "Maskierte Geheimnisse" in page.inner_text("body"))
    page.select_option("#language-select", "ar"); page.wait_for_timeout(300)
    check("language switcher sets RTL for Arabic", page.evaluate("document.documentElement.dir") == "rtl")
    page.select_option("#language-select", "auto"); page.wait_for_timeout(300)

    # 10. Single sun/moon theme button toggles dark/light
    page.evaluate("document.documentElement.dataset.theme = 'dark'")
    page.click("#theme-toggle"); page.wait_for_timeout(150)
    check("sun/moon button switches to light theme", page.evaluate("document.documentElement.dataset.theme") == "light")
    page.click("#theme-toggle"); page.wait_for_timeout(150)
    check("sun/moon button switches back to dark theme", page.evaluate("document.documentElement.dataset.theme") == "dark")

    check("no uncaught errors in popup", not errors, "; ".join(errors)[:200])
    browser.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results)-len(failed)}/{len(results)} popup checks passed")
sys.exit(1 if failed else 0)
