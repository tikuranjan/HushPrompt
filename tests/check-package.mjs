// Static checks on the packaged extension: manifest shape, referenced files, permission scope.
// Run with: node tests/check-package.mjs
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const fail = (msg) => failures.push(msg);
const exists = (rel) => existsSync(join(root, rel));

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));

if (manifest.manifest_version !== 3) fail('manifest_version must be 3');
if (!/^\d+(\.\d+){0,3}$/.test(manifest.version)) fail(`invalid version: ${manifest.version}`);

// Every file the manifest references must exist in the package
const referenced = [
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  manifest.action?.default_popup,
  manifest.background?.service_worker,
  manifest.storage?.managed_schema,
  ...(manifest.content_scripts || []).flatMap((c) => c.js || []),
  ...(manifest.web_accessible_resources || []).flatMap((w) => w.resources.filter((r) => !r.includes('*'))),
].filter(Boolean);
for (const rel of referenced) if (!exists(rel)) fail(`manifest references missing file: ${rel}`);

// Content scripts must run only on the sites in host_permissions, and no broader
const hosts = new Set(manifest.host_permissions || []);
for (const cs of manifest.content_scripts || []) {
  for (const m of cs.matches || []) if (!hosts.has(m)) fail(`content script match not in host_permissions: ${m}`);
}
for (const h of hosts) if (h === '<all_urls>' || h.includes('*://*') || h === 'https://*/*') fail(`overly broad host permission: ${h}`);

// Least privilege: only the permissions the code actually needs
const allowedPermissions = new Set(['storage']);
for (const p of manifest.permissions || []) if (!allowedPermissions.has(p)) fail(`unexpected permission: ${p}`);

// Commands: one shortcut, valid shape
for (const [name, cmd] of Object.entries(manifest.commands || {})) {
  if (!cmd.suggested_key?.default) fail(`command ${name} has no default key`);
  if (!cmd.description) fail(`command ${name} has no description`);
}

// Extension pages must not load remote scripts (MV3 CSP would block them anyway)
const htmlFiles = ['popup/popup.html', 'onboarding/welcome.html'];
for (const rel of htmlFiles) {
  if (!exists(rel)) continue;
  const html = readFileSync(join(root, rel), 'utf8');
  if (/<script[^>]+src=["']https?:/i.test(html)) fail(`${rel} loads a remote script`);
  if (/<script(?![^>]*src=)[^>]*>[\s\S]*?<\/script>/i.test(html)) fail(`${rel} has an inline script (blocked by MV3 CSP)`);
}

// Localisation: every locale must parse, define every English key, keep the same placeholders,
// and respect Chrome's 132-character limit on the extension description.
import { readdirSync } from 'node:fs';
const localesDir = join(root, '_locales');
const placeholders = (text) => (text.match(/\$\d+/g) || []).sort().join(',');
const en = JSON.parse(readFileSync(join(localesDir, 'en', 'messages.json'), 'utf8'));
const locales = readdirSync(localesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
if (manifest.default_locale !== 'en') fail('default_locale must be en');
for (const code of locales) {
  let catalog;
  try {
    catalog = JSON.parse(readFileSync(join(localesDir, code, 'messages.json'), 'utf8'));
  } catch (err) {
    fail(`_locales/${code}/messages.json is not valid JSON: ${err.message}`);
    continue;
  }
  const missing = Object.keys(en).filter((k) => !(k in catalog));
  if (missing.length) fail(`_locales/${code} is missing keys: ${missing.slice(0, 5).join(', ')}`);
  for (const [key, entry] of Object.entries(catalog)) {
    const text = entry && entry.message;
    if (!text || !text.trim()) { fail(`_locales/${code}.${key} is empty`); continue; }
    if (en[key] && placeholders(text) !== placeholders(en[key].message)) {
      fail(`_locales/${code}.${key} has different placeholders from English`);
    }
  }
  if (catalog.extDesc && catalog.extDesc.message.length > 132) {
    fail(`_locales/${code} extDesc is ${catalog.extDesc.message.length} characters (limit 132)`);
  }
}
if (locales.length < 15) fail(`expected at least 15 locales (English plus 14), found ${locales.length}`);

// Ensure no macOS metadata files (.DS_Store) are present in the package
function scanJunk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name.startsWith('._')) {
      fail(`junk metadata file present: ${join(dir, entry.name)}`);
    } else if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '.git') {
      scanJunk(join(dir, entry.name));
    }
  }
}
scanJunk(root);

if (failures.length) {
  console.error('Package check FAILED:\n' + failures.map((f) => '  - ' + f).join('\n'));
  process.exit(1);
}
console.log(`Package check passed: ${referenced.length} referenced files present, permissions limited to [${[...allowedPermissions]}], ${locales.length} locales validated.`);
