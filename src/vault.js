// src/vault.js
// Milestone 2: Ephemeral in-memory round-trip vault with duplicate handling & partial-token detection.

import { detectSecrets, normaliseRules } from './detectors.js';

export const TOKEN_REGEX = /\[\[MASK_[A-Z0-9_]+_\d+\]\]/g;
const INCOMPLETE_TAIL_REGEX = /\[\[(?:M(?:A(?:S(?:K(?:_[A-Z0-9_]*)?)?)?)?)?(?:\])?$/;

export class SessionVault {
  constructor() {
    this.rawToToken = new Map();
    this.tokenToRaw = new Map();
    this.typeCounters = new Map();
    this.customTerms = [];
    this.totalReplacements = 0;
    this.allowlist = new Set(); // values the user chose to never mask in this tab
    this.customRules = [];
  }

  setCustomRules(rules) {
    this.customRules = normaliseRules(rules);
  }

  // Single detection entry point: built-in detectors + custom terms + custom rules.
  detect(text) {
    return detectSecrets(text, this.customTerms, this.customRules).filter(
      (m) => !this.allowlist.has(m.value)
    );
  }

  allow(value) {
    this.allowlist.add(String(value));
  }

  // Single letters would mask every matching character, so terms must be 2-200 characters.
  setCustomTerms(terms) {
    const cleaned = Array.isArray(terms) ? terms : [];
    this.customTerms = [
      ...new Set(cleaned.map((t) => String(t).trim()).filter((t) => t.length >= 2 && t.length <= 200)),
    ].slice(0, 500);
  }

  getOrCreateToken(type, rawValue) {
    if (this.rawToToken.has(rawValue)) {
      return this.rawToToken.get(rawValue);
    }
    const nextCount = (this.typeCounters.get(type) || 0) + 1;
    this.typeCounters.set(type, nextCount);
    const token = `[[MASK_${type}_${nextCount}]]`;

    this.rawToToken.set(rawValue, token);
    this.tokenToRaw.set(token, rawValue);
    return token;
  }

  mask(text, excluded = new Set()) {
    const matches = detectSecrets(text, this.customTerms, this.customRules).filter(
      (m) => !excluded.has(m.value) && !this.allowlist.has(m.value)
    );
    if (matches.length === 0) {
      return { maskedText: text, count: 0, items: [] };
    }

    let output = text;
    // Replace right-to-left so earlier string offsets remain accurate
    for (let i = matches.length - 1; i >= 0; i--) {
      const { type, value, start, end } = matches[i];
      const token = this.getOrCreateToken(type, value);
      output = output.slice(0, start) + token + output.slice(end);
    }

    this.totalReplacements += matches.length;

    return {
      maskedText: output,
      count: matches.length,
      items: matches.map((m) => ({
        type: m.type,
        token: this.rawToToken.get(m.value),
      })),
    };
  }

  // Read-only preview of what mask() would produce. Does not store tokens or change any counts,
  // so opening the review panel never consumes placeholder numbers or alters session stats.
  previewMask(text, excluded = new Set()) {
    const matches = this.detect(text).filter((m) => !excluded.has(m.value));
    if (matches.length === 0) return text;
    const counters = new Map(this.typeCounters);
    const tokens = new Map(this.rawToToken);
    let output = text;
    for (let i = matches.length - 1; i >= 0; i--) {
      const { type, value, start, end } = matches[i];
      let token = tokens.get(value);
      if (!token) {
        const next = (counters.get(type) || 0) + 1;
        counters.set(type, next);
        token = `[[MASK_${type}_${next}]]`;
        tokens.set(value, token);
      }
      output = output.slice(0, start) + token + output.slice(end);
    }
    return output;
  }

  unmask(text) {
    if (!text || this.tokenToRaw.size === 0) return text;
    return text.replace(TOKEN_REGEX, (token) => this.tokenToRaw.get(token) ?? token);
  }

  hasCompleteToken(text) {
    if (!text) return false;
    TOKEN_REGEX.lastIndex = 0;
    return TOKEN_REGEX.test(text);
  }

  hasPartialTokenAtEnd(text) {
    if (!text) return false;
    return INCOMPLETE_TAIL_REGEX.test(text);
  }

  getStats() {
    return {
      uniqueSecrets: this.rawToToken.size,
      totalReplacements: this.totalReplacements,
      byType: Object.fromEntries(this.typeCounters),
    };
  }
}
