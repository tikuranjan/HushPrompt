"""
End-to-end checks for the content-script send gate, review panel, and restoration.
Runs real Chromium with trusted keyboard/mouse input. The extension's src/*.js modules are
served to a mock chat page at https://claude.ai/, with a stub `chrome` API in place of the
extension runtime (the packaged extension cannot be loaded in this sandbox).
"""
import json, re, sys
from playwright.sync_api import sync_playwright, expect

import os
SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "src")
KEY = "sk-proj-testCanary998877665544332211"
EMAIL = "ops@acme.test"

MOCK_HTML = """<!doctype html><html><body>
<main id="main"><div id="thread"></div>
  <div class="composer">
    <div class="ProseMirror" contenteditable="true" id="editor"></div>
    <button aria-label="Send message" id="send">Send</button>
    <button id="go" type="button">Go</button>
    <button aria-label="Attach file" id="attach" type="button">+</button>
  </div>
</main>
<script>
window.chrome = {
  runtime: { id: 'test-ext', lastError: undefined,
    sendMessage(msg, cb) { if (cb) cb(null); },
    onMessage: { addListener() {} } },
  storage: { local: { get(defaults, cb) { cb(defaults); }, set(obj, cb) { if (cb) cb(); } },
    onChanged: { addListener() {} } }
};
const editor = document.getElementById('editor');
window.__sentCount = 0;
function siteSend() {
  const text = editor.innerText;
  if (!text.trim()) return;
  window.__sentCount++;
  const userBubble = document.createElement('div');
  userBubble.setAttribute('data-testid', 'user-message');
  userBubble.textContent = text;
  document.getElementById('thread').appendChild(userBubble);
  editor.textContent = '';
  fetch('/api/send', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: text }) })
    .then(r => r.json()).then(j => {
      const wrap = document.createElement('div');
      wrap.setAttribute('data-testid', 'assistant-message');
      const p = document.createElement('p');
      p.textContent = j.reply;
      wrap.appendChild(p);
      document.getElementById('thread').appendChild(wrap);
    });
}
editor.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); siteSend(); }
});
document.getElementById('send').addEventListener('click', siteSend);
</script>
<script type="module" src="/ext/src/content.js"></script>
</body></html>"""

captured = []  # POST bodies that reached the "network"

def handle_api(route, request):
    body = request.post_data or ""
    captured.append(body)
    prompt = json.loads(body).get("prompt", "")
    tokens = re.findall(r"\[\[MASK_[A-Z0-9_]+_\d+\]\]", prompt)
    reply = "Rotate and notify: " + (" and ".join(tokens) if tokens else "nothing to do.")
    route.fulfill(status=200, content_type="application/json", body=json.dumps({"reply": reply}))

def handle_src(route, request):
    name = request.url.split("/ext/src/")[1]
    with open(f"{SRC}/{name}", "rb") as f:
        route.fulfill(status=200, content_type="application/javascript", body=f.read())


# Chrome i18n stub backed by the real English catalogue on disk
import os as _os
_EN_PATH = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "..", "..", "_locales", "en", "messages.json")
_EN = json.load(open(_EN_PATH, encoding="utf-8"))
_I18N_JS = "window.__MSG = " + json.dumps({k: v["message"] for k, v in _EN.items()}) + ";\n" + r"""
const __i18n = { getUILanguage() { return 'en'; }, getMessage(key, subs) {
  const m = window.__MSG[key]; if (!m) return '';
  const list = Array.isArray(subs) ? subs : (subs !== undefined ? [subs] : []);
  return m.replace(/\$(\d+)/g, (_, n) => (list[Number(n) - 1] ?? ''));
} };
"""
MOCK_HTML = MOCK_HTML.replace("<script>\nwindow.chrome = {", "<script>\n" + _I18N_JS + "window.chrome = {\n  i18n: __i18n,", 1)
assert "__i18n" in MOCK_HTML

results = []
def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail and not cond else ""))

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chromium", headless=False)
    xvfb_ok = True
    page = browser.new_page()
    page.route("https://claude.ai/", lambda r, q: r.fulfill(status=200, content_type="text/html", body=MOCK_HTML))
    page.route("https://claude.ai/api/**", handle_api)
    page.route("https://claude.ai/ext/src/**", handle_src)
    page_errors = []
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    page.goto("https://claude.ai/")
    page.wait_for_selector("#lapf-status-pill", timeout=10000)
    check("status pill injected by content script", True)

    editor = page.locator("#editor")
    editor.click()

    # 1. Plain text passes through without a review step
    page.keyboard.type("hello world")
    page.keyboard.press("Enter")
    page.wait_for_timeout(400)
    check("plain prompt sent without review", page.evaluate("window.__sentCount") == 1 and "hello world" in captured[-1])
    check("no review panel for clean prompt", page.locator("#lapf-review").count() == 0)

    # 2. Secret + Enter opens review; nothing is sent yet
    base_sent = len(captured)
    page.keyboard.type(f"key {KEY} for {EMAIL}")
    page.keyboard.press("Enter")
    page.wait_for_selector("#lapf-review", timeout=3000)
    check("review panel opens on Enter with secret", True)
    check("nothing sent while review open", len(captured) == base_sent)
    panel_text = page.locator("#lapf-review").inner_text()
    check("panel never shows full key", KEY not in panel_text and EMAIL not in panel_text, panel_text[:120])

    # 3. Send masked: masked body leaves, reply restores real values on screen
    page.get_by_role("button", name=re.compile(r"Send with \d+ masked")).click()
    page.wait_for_timeout(600)
    sent = captured[-1] if len(captured) > base_sent else ""
    check("network body contains no raw key or email", sent and KEY not in sent and EMAIL not in sent, sent[:200])
    check("network body contains placeholders", "[[MASK_API_TOKEN_1]]" in sent and "[[MASK_EMAIL_1]]" in sent, sent[:200])
    check("review panel closed after send", page.locator("#lapf-review").count() == 0)
    reply_text = page.locator('[data-testid="assistant-message"]').last.inner_text()
    check("reply shows restored real values", KEY in reply_text and EMAIL in reply_text, reply_text)
    check("user bubble stays as sent (masked)", "[[MASK_API_TOKEN_1]]" in page.locator('[data-testid="user-message"]').last.inner_text())

    # 4. Esc cancels: nothing sent, prompt unchanged
    base_sent = len(captured)
    page.keyboard.type(f"again {KEY}")
    page.keyboard.press("Enter")
    page.wait_for_selector("#lapf-review", timeout=3000)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    check("Esc closes review", page.locator("#lapf-review").count() == 0)
    check("Esc sends nothing", len(captured) == base_sent)
    check("Esc leaves prompt unchanged", KEY in editor.inner_text())
    editor.fill("") if False else page.evaluate("document.getElementById('editor').textContent=''")

    # 4b. Focus: Tab stays inside the panel, and Esc returns focus to the prompt box
    base_sent = len(captured)
    editor.click()
    page.keyboard.type(f"focus check {KEY}")
    page.keyboard.press("Enter")
    page.wait_for_selector("#lapf-review", timeout=3000)
    in_panel = lambda: page.evaluate("document.getElementById('lapf-review').contains(document.activeElement)")
    seen_outside = False
    for _ in range(8):
        page.keyboard.press("Tab")
        if not in_panel():
            seen_outside = True
    check("Tab cycles inside review panel", not seen_outside)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    focus_back = page.evaluate("document.activeElement && document.activeElement.id === 'editor' || document.activeElement.isContentEditable")
    check("Esc returns focus to prompt box", focus_back)
    page.evaluate("document.getElementById('editor').textContent=''")

    # 4c. Details card from the status pill: opens, shows counts, pauses, closes on Esc
    pill = page.locator("#lapf-status-pill")
    pill.click()
    page.wait_for_selector("#lapf-details", timeout=2000)
    check("status pill opens details card", page.locator("#lapf-details").count() == 1)
    check("details card shows session counts", "masked this session" in page.locator("#lapf-details").inner_text())
    page.locator("#lapf-details button").first.click()
    page.wait_for_timeout(300)
    check("details card pauses masking", "Paused" in pill.inner_text(), pill.inner_text())
    page.locator("#lapf-details button").first.click()
    page.wait_for_timeout(300)
    check("details card resumes masking", "Paused" not in pill.inner_text(), pill.inner_text())
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    check("Esc closes details card", page.locator("#lapf-details").count() == 0)

    # 4d. Neutral-label send button ("Go") is gated; attach control is not
    base_sent = len(captured)
    editor.click()
    page.keyboard.type(f"go check {KEY}")
    page.click("#go")
    page.wait_for_selector("#lapf-review", timeout=3000)
    check("neutral-label Go button is gated", True)
    check("Go button sends nothing before review", len(captured) == base_sent)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    page.evaluate("document.getElementById('editor').textContent=''")
    editor.click()
    page.keyboard.type(f"attach check {KEY}")
    page.click("#attach")
    page.wait_for_timeout(300)
    check("attach control is not gated", page.locator("#lapf-review").count() == 0)
    page.evaluate("document.getElementById('editor').textContent=''")

    # 5. Send-button click path is gated too
    base_sent = len(captured)
    page.evaluate("document.getElementById('editor').textContent=''")
    editor.click()
    page.keyboard.type(f"click path {KEY}")
    page.click("#send")
    page.wait_for_selector("#lapf-review", timeout=3000)
    check("send button click opens review", True)
    check("send button click sends nothing yet", len(captured) == base_sent)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    page.evaluate("document.getElementById('editor').textContent=''")

    # 6. Per-item Ignore: that value is sent as written, others masked
    base_sent = len(captured)
    editor.click()
    page.keyboard.type(f"mail {EMAIL} key {KEY}")
    page.keyboard.press("Enter")
    page.wait_for_selector("#lapf-review", timeout=3000)
    page.locator("#lapf-review button", has_text="Ignore").first.click()
    pressed = page.locator("#lapf-review button[aria-pressed]").first.get_attribute("aria-pressed")
    check("ignore toggle exposes aria-pressed=true", pressed == "true", str(pressed))
    check("per-tab allow uses clear wording", page.locator("#lapf-review button", has_text="Allow in this tab").count() >= 1)
    page.get_by_role("button", name=re.compile(r"Send with \d+ masked")).click()
    page.wait_for_timeout(600)
    sent = captured[-1] if len(captured) > base_sent else ""
    check("ignored item sent as written", EMAIL in sent, sent[:200])
    check("non-ignored item still masked", KEY not in sent and "[[MASK_API_TOKEN_1]]" in sent, sent[:200])

    # 7. Fail-closed: prompt box markup changes, Enter must be held, not sent raw
    base_sent = len(captured)
    page.evaluate("document.getElementById('editor').removeAttribute('contenteditable')")
    page.evaluate("document.getElementById('editor').contentEditable='true'")  # still editable, but the selector no longer matches
    page.evaluate("document.getElementById('editor').className=''")
    editor.click()
    page.keyboard.type(f"raw {KEY}")
    page.keyboard.press("Enter")
    page.wait_for_timeout(500)
    check("unrecognised prompt box: Enter held, nothing sent", len(captured) == base_sent, f"sent {len(captured)-base_sent} body")
    warn = page.locator("#lapf-status-pill").inner_text()
    check("unrecognised prompt box: warning shown", "not recognised" in warn or "blocked" in warn.lower(), warn)

    check("no uncaught page errors during run", not page_errors, "; ".join(page_errors)[:200])
    browser.close()

failed = [r for r in results if not r[1]]
print(f"\n{len(results)-len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
