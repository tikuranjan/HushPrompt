# Privacy Policy: HushPrompt — Local AI Privacy Firewall

Last updated: December 16, 2026

## Summary

HushPrompt — Local AI Privacy Firewall processes everything on your computer. It does not send your prompts, your settings, or any other data to us or to anyone else. It has no accounts, no analytics, and no advertising.

## What the extension reads

On claude.ai, chatgpt.com, and gemini.google.com only, it reads the text you type into the chat's prompt box, and it reads the assistant's replies on the page so it can restore masked values. It does this inside your browser, in the page where the chat runs.

## What the extension stores, and where

| Data | Where | Kept until |
|------|-------|-----------|
| Your custom names and project codes | Chrome local extension storage on your computer | You delete them or uninstall the extension |
| Your custom detector rules | Chrome local extension storage on your computer | You delete them or uninstall the extension |
| Whether masking is on or paused | Chrome local extension storage on your computer | You change it or uninstall |
| Masked values (the real secrets) | Memory of the chat tab only | The tab is closed or reloaded |
| "Allow in this tab" choices | Memory of the chat tab only | The tab is closed or reloaded |
| Recent activity (mask types and times, never values) | Chrome session storage on your computer | The browser closes |
| Toolbar count | Chrome session storage on your computer | The tab closes |

Real secret values are never written to disk and never appear in the activity log or the toolbar badge.

## What leaves your computer

Nothing. The extension makes no network requests of its own. The only data that leaves your computer is the prompt you choose to send, and it leaves as masked placeholders (for example `[[MASK_API_TOKEN_1]]`) unless you choose to send a value as written. That sending is done by the chat site, under that site's own privacy policy.

## Permissions and why we need them

- **Storage:** to save your settings, custom terms, and rules on your computer.
- **Access to claude.ai, chatgpt.com, and gemini.google.com:** to check the prompt box before you send, and to restore masked values in replies. The extension does not run on any other website.

## Team deployments

An administrator who deploys the extension through Chrome enterprise policy can set locked terms, locked rules, and whether users may pause masking. Those settings stay on the device and are not reported back to anyone.

## Children

The extension is not directed at children under 13.

## Changes

If this policy changes, the new version will be published with an updated date and in the extension's store listing.

## Contact

[YOUR CONTACT EMAIL]
