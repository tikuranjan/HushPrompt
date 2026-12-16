// src/detectors.js
// Milestone 1: Zero-dependency secret, PII, and custom-term detector with overlap resolution.

const PLACEHOLDER_ENV_VALUES = new Set([
  'changeme',
  'change_me',
  'your_api_key',
  'your_api_key_here',
  'your_secret_here',
  'your_token_here',
  'placeholder',
  'example',
  'sample',
  'dummy',
  'test',
  'none',
  'null',
  'undefined',
  'true',
  'false',
  'redacted',
]);

const PATTERNS = [
  {
    type: 'PRIVATE_KEY',
    regex: /-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]+?-----END [A-Z0-9 ]+PRIVATE KEY-----/g,
  },
  {
    type: 'CONN_STRING',
    regex: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps):\/\/[^\s"'`<>]+/gi,
  },
  {
    type: 'JWT',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    type: 'AWS_KEY',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    type: 'API_TOKEN',
    regex: /\b(?:sk-proj-[a-zA-Z0-9_-]{20,}|sk-ant-[a-zA-Z0-9_-]{20,}|sk-[a-zA-Z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{36,}|github_pat_[A-Za-z0-9_]{22,}|xox[baprs]-[0-9a-zA-Z-]{10,}|AIza[0-9A-Za-z_-]{35}|(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{16,}|hf_[a-zA-Z0-9]{20,})\b/g,
  },
  {
    type: 'BEARER_TOKEN',
    regex: /\bBearer\s+([A-Za-z0-9._~+/=-]{16,})/gi,
    captureGroup: 1,
  },
  {
    // Masks only the value in KEY=VALUE pairs so the AI still sees the variable name
    type: 'ENV_SECRET',
    regex: /\b[A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PWD|CREDENTIAL|AUTH)[A-Za-z0-9_]*\s*=\s*(['"]?)([^\s'"\n]{6,})\1/gi,
    captureGroup: 2,
    validate: (val) => {
      const lower = val.toLowerCase();
      if (PLACEHOLDER_ENV_VALUES.has(lower)) return false;
      if (/^\*+$/.test(val) || /^x+$/i.test(val)) return false;
      return true;
    },
  },
  {
    type: 'EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    type: 'IPV4',
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/g,
  },
  {
    type: 'PHONE',
    regex: /(?<!\w)(?:\+\d{1,3}[-.\s]?)?(?:\(\d{2,4}\)|\d{3})[-.\s]\d{3,4}[-.\s]\d{4}(?!\w)/g,
  },
];

const RULE_MAX_PATTERN = 200;
const RULE_MAX_COUNT = 50;

// Patterns that can backtrack catastrophically, e.g. (a+)+ or (a|a)*. Rejected by heuristic.
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)(?:[+*]|\{\d*,?\d*\})/;

/**
 * Validate a user-defined detector rule before it is stored or used.
 * @param {{name: string, pattern: string}} rule
 * @returns {{ok: true, type: string, pattern: string} | {ok: false, error: string}}
 */
export function validateRule(rule) {
  const name = String(rule && rule.name !== undefined ? rule.name : '').trim();
  const pattern = String(rule && rule.pattern !== undefined ? rule.pattern : '');

  if (name.length < 1 || name.length > 40) return { ok: false, error: 'Name must be 1–40 characters.' };
  if (pattern.length < 1 || pattern.length > RULE_MAX_PATTERN) {
    return { ok: false, error: `Pattern must be 1–${RULE_MAX_PATTERN} characters.` };
  }
  if (NESTED_QUANTIFIER.test(pattern)) {
    return { ok: false, error: 'Pattern has a nested repeat that can be very slow. Simplify it.' };
  }

  let compiled;
  try {
    compiled = new RegExp(pattern, 'g');
  } catch (err) {
    return { ok: false, error: `Invalid pattern: ${err.message}` };
  }
  if (compiled.test('')) return { ok: false, error: 'Pattern must not match empty text.' };

  const type = 'CUSTOM_RULE_' + name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  if (type === 'CUSTOM_RULE_') return { ok: false, error: 'Name must contain letters or numbers.' };

  return { ok: true, type, pattern };
}

/** Validate and normalise a list of rules, dropping invalid entries. */
export function normaliseRules(rules) {
  if (!Array.isArray(rules)) return [];
  const out = [];
  for (const r of rules) {
    const v = validateRule(r);
    if (v.ok) out.push(v);
    if (out.length >= RULE_MAX_COUNT) break;
  }
  return out;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Detect secrets, PII, and custom terms in a prompt string.
 * @param {string} text
 * @param {string[]} customTerms
 * @returns {Array<{type: string, value: string, start: number, end: number}>}
 */
export function detectSecrets(text, customTerms = [], customRules = []) {
  if (!text || typeof text !== 'string') return [];

  const candidates = [];

  // User-defined rules (already validated by validateRule)
  for (const rule of customRules) {
    const regex = new RegExp(rule.pattern, 'g');
    let match;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) { regex.lastIndex++; continue; }
      candidates.push({
        type: rule.type,
        value: match[0],
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }

  for (const { type, regex, captureGroup, validate } of PATTERNS) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(text)) !== null) {
      let value = match[0];
      let start = match.index;

      if (captureGroup && match[captureGroup]) {
        value = match[captureGroup];
        const offset = match[0].indexOf(value);
        start = match.index + offset;
      }

      if (validate && !validate(value)) {
        continue;
      }

      candidates.push({
        type,
        value,
        start,
        end: start + value.length,
      });
    }
  }

  // Custom terms (names, internal project codenames, client names), longest-first
  const sortedTerms = [...new Set(customTerms.map((t) => String(t).trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length);

  for (const term of sortedTerms) {
    const termRegex = new RegExp(`(?<![A-Za-z0-9_])${escapeRegex(term)}(?![A-Za-z0-9_])`, 'gi');
    let match;
    while ((match = termRegex.exec(text)) !== null) {
      candidates.push({
        type: 'CUSTOM',
        value: match[0],
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }

  // Sort by earliest start, then longest span; drop inner overlapping matches
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);

  const resolved = [];
  let lastEnd = -1;
  for (const item of candidates) {
    if (item.start >= lastEnd) {
      resolved.push(item);
      lastEnd = item.end;
    }
  }

  return resolved;
}
