# Manual test checklist: run before every release

Run on claude.ai, chatgpt.com, and gemini.google.com. Record pass or fail and the browser version for each site.

## Install
1. Open chrome://extensions, turn on Developer mode, and load the unpacked folder. Expect no errors on the card.
2. Expect the onboarding page to open on first install.
3. Reload each chat tab after install or update. Expect the status pill, with the site name, in the bottom-right corner.

## Masking and review
4. Type a plain sentence and press Enter. Expect it to send with no review panel.
5. Type a fake key (for example `sk-proj-testCanary998877665544332211`) and an email, then press Enter. Expect the review panel above the prompt box, showing the masked preview.
6. Choose "Send with N masked." Expect the reply to show the real values on screen.
7. Open DevTools → Network before step 6. Expect the outgoing request to contain only `[[MASK_...]]` placeholders and no raw key or email.
8. Press Esc on the review panel. Expect nothing to be sent, the prompt unchanged, and focus back in the prompt box.
9. Click the Send button (not Enter) with a secret in the prompt. Expect the review panel.
10. Use "Ignore" on one item and send. Expect only that item to be sent as written.
11. Use "Allow in this tab" on an item, then send another prompt with the same value. Expect it not to be flagged.
12. Tab through the review panel. Expect focus to stay inside it.

## Status and controls
13. Click the status pill. Expect the details card with counts. Use the pause button. Expect the pill to show paused. Resume. Press Esc to close.
14. Press Ctrl+Shift+Y (Command+Shift+Y on Mac). Expect masking to toggle.
15. Open the popup and run **Run Self-Test** on an empty prompt box. Expect all checks to pass.

## Failure handling
16. Disable the extension's access to the site (chrome://extensions → Site access), reload the tab. Expect a red `!` on the toolbar icon, with a tooltip saying masking is not active. Restore access and reload. Expect the badge to clear.
17. Paste a very long prompt (over 200,000 characters). Expect the send to be held with a warning, not sent.

## Popup
18. Add a custom term and a custom rule. Test the rule in the tester. Expect the expected match hints.
19. Export the terms, then import the file. Expect no duplicates.
20. Switch the system to light mode, then dark mode. Expect both themes to be readable.
21. Turn on reduced motion in the operating system. Expect no transitions in the popup or pill.

## Accessibility
22. Run a screen reader (NVDA, VoiceOver, or JAWS) through the review panel and the details card. Expect the dialog name, the item buttons, and their pressed state to be announced.

## Team policy (if deploying to an organisation)
23. Apply a managed policy with `lockedTerms`, `lockedRules`, and `disablePause: true`. Expect the popup notice, no pause control in the details card, and the shortcut to do nothing.

## Localisation
24. Set the browser language to each supported language (for example Japanese, Arabic, German). Open the popup and a chat tab. Expect the text to be translated, with no raw message names such as `statsMasked`. For Arabic, expect right-to-left layout.

## Sign-off
Tester: ______  Date: ______  Chrome version: ______  Result: pass / fail (list failing steps)
