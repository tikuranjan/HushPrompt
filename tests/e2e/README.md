# Browser end-to-end checks

These checks run the real content-script modules in Chromium against a mock chat page at `https://claude.ai/`. They use trusted keyboard and mouse input, and they check the network payload the mock site sends.

The packaged extension cannot be loaded in some sandboxed or headless environments. These tests replace the `chrome` extension API with a small stub, so they cover the send gate, review panel, and restoration logic. They do not cover the manifest, service worker, or popup. Those still need the manual checklist on the real sites.

## Run

```bash
pip install playwright && python -m playwright install chromium
xvfb-run -a python tests/e2e/run_mock_e2e.py    # Linux; on macOS or Windows, drop xvfb-run
```

Exit code 0 means all checks passed.

## Popup checks

`tests/e2e/run_popup_e2e.py` loads the popup over local HTTP with a stubbed `chrome.*` API. It checks status on non-chat and chat tabs, rule validation and the tester, terms normalisation and export, self-test messaging, and the managed-policy lock.

```bash
python3 -m http.server 8765 --bind 127.0.0.1    # from the extension root, in another terminal
xvfb-run -a python tests/e2e/run_popup_e2e.py
```
