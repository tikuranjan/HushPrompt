# Security and Privacy Review: HushPrompt — Local AI Privacy Firewall v0.4.1

## Scope

Reviewed: manifest, service worker, content scripts, site adapters, detectors, vault, popup, onboarding page, and tests. Method: static review and automated scans (network calls, DOM writes, message surfaces, permissions). This is not a penetration test and has not yet been run in a live browser.

## Trust model

- Prompt text is read only on the three listed chat sites.
- Raw values exist only in the content script's memory for that tab.
- The only persistent data is the user's custom terms, in `chrome.storage.local`.
- The session activity log holds mask types and timestamps. It never holds values, and it is in `chrome.storage.session`, which is not accessible to web pages or content scripts.

## Findings

| ID | Severity | Finding | Status |
|----|----------|---------|--------|
| S1 | High | Background worker accepted runtime messages without checking the sender. | **Fixed:** only messages from this extension's own ID are accepted. |
| S2 | High | Oversized prompts could make regex scanning slow, and a timeout could fail open. | **Fixed:** prompts over 200,000 characters are held, never sent unscanned. |
| S3 | Medium | Single-character custom terms would mask every matching letter, breaking prompts. | **Fixed:** terms must be 2–200 characters, with at most 500 terms. Enforced in the vault, popup, and import. |
| S4 | Low | Popup used `innerHTML` for a value it controls. Safe today, but fragile. | **Fixed:** switched to `textContent`. |
| S5 | Info | No network calls, analytics, or remote code. The only host permissions are the three chat sites. | Verified by scan. |
| S6 | Info | Review panel and self-test write prompt text with `textContent` only. Prompt text is never parsed as HTML. | Verified by review. |
| S7 | Medium | If `loader.js` fails to load `content.js`, masking is silently off and the user sees no warning. | **Fixed (v0.4.2):** the background worker pings each supported chat tab 2 seconds after it loads. A tab with no response shows a red `!` badge and a tooltip to reload. |
| S8 | Low | `web_accessible_resources` exposes `src/*.js` to the chat sites. The page can load these files, but they hold no secrets. | **Accepted.** Needed for the dynamic import. Narrow it if the loader is restructured. |
| S9 | Info | Restored values are written into the page DOM, so the site's own scripts can read them. | **Accepted, inherent to restoration.** Documented for users. |
| S10 | Low | Review panel shows the first two characters of each value. | **Accepted.** Lets users recognise items. Can be reduced to type-only if needed. |

| S11 | Medium | Custom regex rules add a ReDoS (slow-regex) risk and a way to misconfigure masking. | **Mitigated (v0.5.0):** patterns are limited to 200 characters, must compile, must not match empty text, and are rejected if they contain a nested repeat such as `(a+)+`. Text is already capped at 200,000 characters. The heuristic is not a full ReDoS analyser, so the cap and nested-repeat check are the main defences. |
| S12 | Medium | Team policies (`chrome.storage.managed`) could be read by the wrong context or bypassed. | **Mitigated:** only the background worker reads managed storage. Content scripts receive it via a sender-checked message. Locked rules and terms go through the same validation as user entries. Pausing is blocked when `disablePause` is set, both in the content script and in the keyboard shortcut. |

| S13 | High | If a chat site changed its prompt-box markup, Enter in that box would not be gated, so the raw prompt would be sent. | **Fixed (v0.5.1):** Enter in any non-empty editable element that is not recognised is held with a warning. Verified by the browser test, which fails when the fallback is removed. |
| S14 | Medium | If a site renamed its send button, clicks on it would bypass the gate. | **Fixed (v0.5.1):** any button whose label, test ID, or title contains "send" or "submit" goes through the gate. Limit: a button with a neutral label such as "Go" is not detected. The self-test and manual checklist cover this. |

| S15 | Low | The preview shows the raw value of any item the user chose to ignore, and email hints show the domain. | **Accepted.** Both are on the user's own screen, for the user's own prompt. The preview is read-only and never stored. The browser test confirms the default panel never shows a full key or email. |

## Residual risks

- **Pattern heuristics.** The nested-repeat check does not catch every slow pattern. Keep the rule count and text size caps in place.

- **Site DOM changes.** If a chat site changes its markup, masking or the send gate can fail. The gate fails closed, but the user may see frequent warnings. The self-test is the early warning.
- **Unlisted names.** Names not in the custom list are not detected. The UI states this, but users can still assume more protection than exists.
- **Attachments and images.** Not scanned.
- **Extension updates.** A compromised update would have full access to the chat pages. Mitigation: minimal permissions, no remote code, and reproducible builds once a release pipeline exists.

## Pre-release checklist

1. Run the live-browser checks on claude.ai, chatgpt.com, and gemini.google.com, including the DevTools network check for masked payloads.
2. Confirm the self-test passes on each site.
3. Confirm no network requests are made by the extension (DevTools → Network, filtered to extension origin).
4. Re-run `npm test`.
5. Confirm the red `!` badge appears when the content script is blocked (for example, by disabling the extension's site access) and clears after reload.
