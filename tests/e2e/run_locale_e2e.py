"""
Localization checks: loads the popup in every locale and confirms that
(1) no raw message key is shown (a missing translation would show its key name),
(2) the popup renders right-to-left for Arabic,
(3) screenshots are saved for visual review.
Start the server first: python3 -m http.server 8765 (from the extension root).
"""
import json, os, re, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
BASE = "http://127.0.0.1:8765"
LOCALES = sorted(d for d in os.listdir(os.path.join(ROOT, "_locales")))
KEY_LIKE = re.compile(r"\b(?:[a-z]+[A-Z][A-Za-z]*)\b")

def stub_for(code):
    msgs = json.load(open(os.path.join(ROOT, "_locales", code, "messages.json"), encoding="utf-8"))
    flat = {k: v["message"] for k, v in msgs.items()}
    return ("window.__MSG = " + json.dumps(flat, ensure_ascii=False) + ";\n" + r"""
const __i18n = { getUILanguage() { return '__CODE__'; }, getMessage(key, subs) {
  const m = window.__MSG[key]; if (!m) return '';
  const list = Array.isArray(subs) ? subs : (subs !== undefined ? [subs] : []);
  return m.replace(/\$(\d+)/g, (_, n) => (list[Number(n) - 1] ?? ''));
} };
window.chrome = {
  i18n: __i18n,
  runtime: { id: 'test', lastError: undefined, sendMessage(m, cb) { if (cb) cb(null); } },
  storage: {
    local: { get(d, cb) { cb(d); return Promise.resolve(d); }, set(o, cb) { if (cb) cb(); return Promise.resolve(); } },
    session: { get(d, cb) { cb(d); return Promise.resolve(d); }, onChanged: { addListener() {} } },
    managed: { get(d, cb) { cb(d); return Promise.resolve(d); } },
    onChanged: { addListener() {} },
  },
  tabs: {
    query(q, cb) { cb([{ id: 1, url: 'https://claude.ai/chat/x' }]); },
    sendMessage(id, m, cb) { window.chrome.runtime.lastError = { message: 'no' }; if (cb) cb(undefined); },
  },
};
""").replace("__CODE__", code)

results = []
def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok or not detail else f"  [{detail}]"))

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chromium", headless=False)
    for code in LOCALES:
        ctx = browser.new_context(viewport={"width": 360, "height": 1100}, locale="en-US")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.add_init_script(stub_for(code))
        page.goto(f"{BASE}/popup/popup.html")
        page.wait_for_timeout(500)
        text = page.inner_text("body")
        leaked = sorted(set(m for m in KEY_LIKE.findall(text) if m not in ("localVerifiable",)))
        check(f"{code}: no raw message keys on screen", not leaked, ", ".join(leaked[:6]))
        check(f"{code}: no uncaught errors", not errors, "; ".join(errors)[:160])
        dirv = page.evaluate("document.documentElement.dir")
        if code == "ar":
            check("ar: layout is right-to-left", dirv == "rtl", dirv)
        if code in ("ar", "de", "ja"):
            page.screenshot(path=f"/tmp/locale_{code}.png", full_page=True)
        ctx.close()
    browser.close()

print(f"\n{sum(results)}/{len(results)} locale checks passed across {len(LOCALES)} locales")
sys.exit(0 if all(results) else 1)
