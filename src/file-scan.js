// src/file-scan.js
// Local-only helpers for scanning a text file and suggesting names to protect.
// Nothing in this module touches the network or storage.

import { detectSecrets } from './detectors.js';

export const MAX_SCAN_CHARS = 200000; // same cap as prompt scanning (security review S2)
export const MAX_SCAN_BYTES = 1024 * 1024;
export const SCAN_ACCEPT = '.txt,.csv,.tsv,.log,.md,.json,.yaml,.yml,.xml,.html,.sql,.env,.ini,.conf,.js,.ts,.py';

// Words that start capitalised but are not client or project names.
const COMMON_WORDS = new Set([
  'The', 'This', 'That', 'These', 'Those', 'With', 'From', 'Please', 'Thanks', 'Thank', 'Hello', 'Hi',
  'Dear', 'Hey', 'Yes', 'No', 'And', 'But', 'For', 'Our', 'Your', 'Their', 'Its', 'It', 'I', 'We', 'You',
  'They', 'He', 'She', 'In', 'On', 'At', 'By', 'To', 'Of', 'As', 'If', 'When', 'Where', 'What', 'Why',
  'How', 'Who', 'Note', 'Error', 'Warning', 'Info', 'Debug', 'Trace', 'True', 'False', 'Null', 'None',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'API', 'JSON', 'HTTP', 'HTTPS', 'URL', 'SQL', 'AWS', 'GCP', 'CSV', 'TSV', 'XML', 'HTML', 'CSS', 'JS',
  'TODO', 'FIXME', 'GET', 'POST', 'PUT', 'DELETE', 'ID', 'UUID', 'UTC', 'PDF', 'README', 'OK', 'USD', 'EUR',
]);

export function validateScanInput(text, byteLength) {
  if (byteLength > MAX_SCAN_BYTES) {
    return { ok: false, error: 'File is larger than 1 MB. Split it and scan the parts.' };
  }
  if (!text || !text.trim()) {
    return { ok: false, error: 'The file is empty.' };
  }
  if (text.includes('\u0000')) {
    return { ok: false, error: 'This does not look like a text file. Scan text formats only.' };
  }
  if (text.length > MAX_SCAN_CHARS) {
    return { ok: false, error: 'The file has more than 200,000 characters. Split it and scan the parts.' };
  }
  return { ok: true };
}

const NAME_REGEX = /\b[A-Z][A-Za-z0-9&.-]{2,}(?:[ \t]+[A-Z][A-Za-z0-9&.-]{2,}){0,2}\b/g;

// Suggest capitalised phrases that repeat, as candidates for the user's custom terms.
// Multi-word phrases need 2 occurrences, single words need 3, so one-off words are ignored.
export function suggestNames(text, existingTerms = [], limit = 10) {
  const existing = new Set((existingTerms || []).map((t) => String(t).trim().toLowerCase()));
  const counts = new Map();

  for (const match of text.matchAll(NAME_REGEX)) {
    const words = match[0].trim().split(/\s+/);
    while (words.length && COMMON_WORDS.has(words[0])) words.shift();
    while (words.length && COMMON_WORDS.has(words[words.length - 1])) words.pop();
    if (words.length === 0) continue;
    const phrase = words.join(' ');
    if (phrase.length < 3) continue;
    counts.set(phrase, (counts.get(phrase) || 0) + 1);
  }

  const suggestions = [];
  for (const [phrase, count] of counts) {
    const minCount = phrase.includes(' ') ? 2 : 3;
    if (count < minCount) continue;
    if (existing.has(phrase.toLowerCase())) continue;
    if (detectSecrets(phrase).length > 0) continue; // secrets are already masked by the detectors
    suggestions.push({ term: phrase, count });
  }

  return suggestions
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term))
    .slice(0, limit);
}

// Mask a whole file's text with the given vault and summarise by type. Output stays in memory.
export function scanText(text, vault) {
  const { maskedText, count, items } = vault.mask(text);
  const byType = {};
  for (const item of items) {
    byType[item.type] = (byType[item.type] || 0) + 1;
  }
  return { maskedText, count, byType };
}
