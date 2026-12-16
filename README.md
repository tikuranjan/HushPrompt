# PromptShield — Local AI Privacy Firewall

A zero-backend Chrome Manifest V3 extension that masks API keys, credentials, emails, IPs, and custom project names locally before your prompt leaves the browser—and unmasks them live in the AI's streaming reply.

## Folder Structure

```text
local-ai-privacy-firewall/
├── manifest.json           # Manifest V3 config (scoped strictly to Claude, ChatGPT, Gemini)
├── package.json            # ES module config for running local Node tests
├── icons/                  # Extension icons (16x16, 48x48, 128x128)
├── src/
│   ├── detectors.js        # Milestone 1: Regex + custom-term detectors & overlap resolution
│   ├── vault.js            # Milestone 2: Ephemeral per-tab round-trip SessionVault
│   ├── site-adapters.js    # Milestones 3 & 5: Claude, ChatGPT & Gemini editor selectors
│   ├── content.js          # Milestones 3 & 4: Capture-phase send interception + MutationObserver restore
│   └── loader.js           # MV3 content-script ES module bootstrapper
├── popup/
│   ├── popup.html          # Milestone 6: Pause toggle, session counter, custom terms & local trust summary
│   ├── popup.css
│   └── popup.js
└── tests/
    └── run-tests.mjs       # Milestone 1 & 2 Node.js verification suite
```

## Quick Start

### 1. Run the Unit Tests (Milestones 1 & 2)
Requires Node.js 18+:
```bash
node tests/run-tests.mjs
```

### 2. Load Unpacked in Chrome
1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `local-ai-privacy-firewall` folder.
4. Open [claude.ai](https://claude.ai), [chatgpt.com](https://chatgpt.com), or [gemini.google.com](https://gemini.google.com).

### 3. Verify Zero Leaks in Chrome DevTools
1. Open **DevTools → Network** on `claude.ai` or `chatgpt.com`.
2. Paste a test secret (e.g. `sk-proj-testCanary998877665544332211`) into the prompt box and press **Enter**.
3. Inspect the outgoing POST request payload: you will see `[[MASK_API_TOKEN_1]]` sent over the network, while the AI's response renders your original test string on screen.

## Behaviour and Known Limitations (v0.1.1)

- **Fail-closed sending:** Enter or the Send button is blocked, with a visible warning, if the prompt box can't be found, masking throws an error, or any secret is still detectable after masking.
- **Restoration is limited to assistant replies.** If a site changes its message markup, placeholders stay visible on screen instead of being revealed.
- **Not covered:** file attachments, pasted images, and names not listed in Custom Names & Project Codes.
- **Not yet verified in a live browser:** the send interception on each site. Run the DevTools network check above on claude.ai, chatgpt.com, and gemini.google.com before every release.

## Review Before Send (v0.2.0)

When a prompt contains detectable secrets, Enter and Send are held and a review panel opens listing each item by type. Each item can be:

- **Masked** (default), replaced by a placeholder before sending.
- **Ignored** for this send only, sent exactly as written.
- **Always allowed** for the rest of this tab session. Values are never saved to disk.

Keyboard: **Esc** cancels and leaves the prompt unchanged. Nothing is sent until you choose **Send**. The panel shows only short hints of each value, never the full value.

## Self-Test (v0.3.0)

Open the popup on a supported chat and click **Run Self-Test**. It checks detection, masking, and the prompt box on that site using synthetic canary values. It never clicks Send and makes no network requests. It requires an empty prompt box, and it clears the box when it finishes. After installing or updating the extension, reload any open chat tab so the new content script loads.

## Badge, Activity, Shortcut, Onboarding, Terms Sharing (v0.4.0)

- **Toolbar badge:** shows how many items were masked in each tab this browser session.
- **Recent activity:** the popup lists the last 50 mask events by type and time. Values are never stored. The log lives only in session storage and clears when the browser closes.
- **Pause shortcut:** Ctrl+Shift+Y (Command+Shift+Y on Mac) toggles masking. You can change it at chrome://extensions/shortcuts.
- **Onboarding:** a welcome page opens on first install.
- **Terms import and export:** plain text, one term per line, up to 500 terms and 100 KB per import.

## Security Review (v0.4.1)

See `SECURITY-REVIEW.md` for the full review, findings, and pre-release checklist. Fixes in this release: sender verification for runtime messages, term normalisation (2–200 characters, at most 500), fail-closed handling of very long prompts, and safe DOM writes in the popup.

## Unprotected-Tab Warning (v0.4.2)

On a supported chat tab, the background worker checks that the content script is running. If it isn't, the toolbar icon shows a red `!` badge, and its tooltip says masking is not active. Reload the page to restore protection.

## Custom Detector Rules and Team Policy (v0.5.0)

**Custom detector rules.** In the popup, add a named regular expression, for example `INT-\d{6}` for internal ticket IDs. Rules are limited to 200 characters, must compile, must not match empty text, and cannot contain nested repeats such as `(a+)+`. Up to 50 rules are allowed. The built-in tester shows what a rule would match on sample text, without sending anything.

**Team policy (managed storage).** An administrator can deploy these settings with Chrome enterprise policy, using the keys defined in `managed_schema.json`:

- `lockedTerms`: terms that are always masked and cannot be removed by users.
- `lockedRules`: detector rules that are always applied.
- `disablePause`: when `true`, users cannot pause masking, from the popup or the shortcut.

Locked entries are shown in the popup as a notice. Users cannot remove them. Locked entries go through the same validation as user entries.

## Browser End-to-End Checks (v0.5.1)

`tests/e2e/run_mock_e2e.py` drives the real content scripts in Chromium through the send gate, review panel, Esc cancel, send-button path, per-item Ignore, and the fail-closed path for changed site markup. See `tests/e2e/README.md`.

## Package Checks (v0.5.2)

`npm test` now also runs `tests/check-package.mjs`. It confirms that every file the manifest references exists, that content scripts match only the declared hosts, that the extension requests only the `storage` permission, that extension pages load no remote or inline scripts, and that every shortcut has a default key and description.

## Review Panel Improvements (v0.6.0)

- **Anchored to the prompt box:** the review panel sits directly above the prompt box, or below it if there is no room above. If the prompt box scrolls out of view, it falls back to the bottom-right corner.
- **Masked preview:** a read-only line shows the prompt exactly as it will be sent. Opening the panel does not consume placeholder numbers or change session statistics.
- **Clearer hints:** email items show their domain (for example `o•••@acme.test`), which makes them easier to recognise. The local part stays hidden.

## Accessibility (v0.6.1)

- **Focus trap:** while the review panel is open, Tab and Shift+Tab cycle only through its buttons. Esc closes the panel and returns focus to the prompt box.
- **Toggle state:** each "Ignore" button exposes its state with `aria-pressed`, and its accessible name stays constant ("Ignore Email").
- **Labelled pause switch:** the popup's pause control has an accessible name.

## Status Pill, Wording, and Details (v0.7.0)

- **Clearer wording:** "Always allow" is now "Allow in this tab," with a tooltip explaining that the value stays unmasked until the tab closes.
- **Informative pill:** the status pill shows the site and the number masked this session, for example "Claude · 3 masked." Its tooltip lists counts by type.
- **Clickable pill:** clicking the pill opens a details card with session counts by type and a pause or resume control. Pausing applies to all chat tabs. The control is hidden when an organisation has disabled pausing. Esc or a click outside closes the card.

## Themes and Motion (v0.8.0)

- **Light theme:** the popup follows the system setting. Its default is dark, and a light theme applies when the system uses light mode.
- **Consistent card headings** in the popup.
- **Reduced motion:** the popup and the status pill stop all transitions and animations when the system requests reduced motion.
- The review panel and details card stay dark in both modes, for contrast over chat pages.

## Release Readiness (v0.9.0)

- **Send gate:** buttons with neutral labels (for example "Go") are gated when they sit in the composer. Attach, voice, and similar controls are not gated. The extension's own controls are never gated.
- **Icons:** replaced with proper artwork at 16, 48, and 128 pixels.
- **Documents:** `PRIVACY.md` (policy), `STORE-LISTING.md` (store copy and disclosure notes), and `MANUAL-TEST-CHECKLIST.md` (run before every release).

## Popup Corrections (v0.9.1)

- The popup heading matches the product name, "PromptShield — Local AI Privacy Firewall."
- When the popup is opened on a tab that is not a supported chat, it now shows "Not on a chat site" and "No chat tab open," instead of "Active."

## Full Test Run (v0.9.2)

- Unit tests and package checks: `npm test`
- Browser checks on a mock chat page: `tests/e2e/run_mock_e2e.py`
- Browser checks on the popup, with a stubbed Chrome API: `tests/e2e/run_popup_e2e.py`

Still required before release: the manual checklist on the real chat sites (`MANUAL-TEST-CHECKLIST.md`). The sandbox cannot reach them.

Fixes in this release: the popup redraws the custom rule list directly after saving, so the list updates even when storage change events are delayed.

## Localisation (v0.10.0)

The popup, review panel, status pill, details card, and warning messages are translated into 14 languages in addition to English: Spanish, French, German, Portuguese (Brazil), Italian, Japanese, Korean, Chinese (Simplified), Chinese (Traditional), Russian, Arabic, Turkish, Indonesian, and Vietnamese. Hindi is not included.

- Text comes from `_locales/<language>/messages.json`. Chrome chooses the language from the browser's UI setting and falls back to English for any missing message.
- Arabic uses right-to-left layout.
- `npm test` validates every locale: valid JSON, every English key present, placeholders consistent, and the store description within 132 characters.
- `tests/e2e/run_locale_e2e.py` loads the popup in all 15 locales and checks for raw message keys and right-to-left layout.

Not yet localized: the self-test check names, the onboarding page, and the trust-card wording in the review panel's own help text. These remain in English.
# PromptShield
