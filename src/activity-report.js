// src/activity-report.js
// Builds a count-only CSV audit export from the session activity log.
// Input entries are { type, site, at }. Any other field is ignored, so no prompt text or secret value can reach the file.

export const KNOWN_SITES = ['claude.ai', 'chatgpt.com', 'gemini.google.com'];

// Stop spreadsheet apps from running cells that start with a formula character.
export function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function normaliseSite(site) {
  const s = String(site || '').toLowerCase();
  return KNOWN_SITES.includes(s) ? s : 'other';
}

function normaliseType(type) {
  // Built-in types are upper-case codes; custom rule names are shown as their label text.
  return String(type || 'UNKNOWN').replace(/[^A-Za-z0-9_ -]/g, '').slice(0, 60) || 'UNKNOWN';
}

export function buildActivityReport(entries) {
  const groups = new Map();
  for (const e of Array.isArray(entries) ? entries : []) {
    const site = normaliseSite(e && e.site);
    const type = normaliseType(e && e.type);
    const at = Number(e && e.at) || 0;
    const key = `${site}\u0000${type}`;
    const g = groups.get(key) || { site, type, count: 0, first: at, last: at };
    g.count += 1;
    if (at && (!g.first || at < g.first)) g.first = at;
    if (at > g.last) g.last = at;
    groups.set(key, g);
  }

  const iso = (ms) => (ms ? new Date(ms).toISOString() : '');
  const rows = [...groups.values()].sort((a, b) => b.count - a.count || a.site.localeCompare(b.site) || a.type.localeCompare(b.type));
  const total = rows.reduce((sum, r) => sum + r.count, 0);

  const lines = ['site,type,count,first_seen_utc,last_seen_utc'];
  for (const r of rows) {
    lines.push([csvCell(r.site), csvCell(r.type), r.count, csvCell(iso(r.first)), csvCell(iso(r.last))].join(','));
  }
  lines.push(`# total_masked_items,${total}`);
  lines.push('# scope: this browser session only (most recent 50 events)');
  lines.push('# contains counts, types, sites and times only. No prompt text or values are included.');

  return { csv: lines.join('\n') + '\n', total, rowCount: rows.length };
}
