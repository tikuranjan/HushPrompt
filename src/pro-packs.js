// src/pro-packs.js
// Subscription Pro features: Curated rule packs, multi-profile dictionaries, and log/file scrubbing.

export const FREE_LIMITS = {
  maxCustomTerms: 25,
  maxCustomRules: 5,
  maxProfiles: 1,
};

export const RULE_PACKS = [
  {
    id: 'cloud-devops',
    name: 'Cloud & DevOps Pack',
    description: 'Internal AWS/GCP/Azure resource IDs, staging/prod hostnames, and SSH/API prefixes.',
    terms: ['prod-cluster', 'staging-db', 'internal-gateway', 'ops-vault'],
    rules: [
      { name: 'Internal Host', pattern: '[a-z0-9-]+\\.(?:internal|corp|lan|local)\\b' },
      { name: 'Jira / Ticket', pattern: '\\b(?:PROJ|DEV|OPS|SEC)-\\d{2,7}\\b' },
    ],
  },
  {
    id: 'fintech-payments',
    name: 'FinTech & Billing Pack',
    description: 'Invoice IDs, merchant reference codes, and payment ledger identifiers.',
    terms: ['settlement-batch', 'payout-ledger', 'kyc-queue'],
    rules: [
      { name: 'Invoice Ref', pattern: '\\bINV-\\d{4,10}\\b' },
      { name: 'Txn Code', pattern: '\\bTXN_[A-Za-z0-9_-]{6,24}\\b' },
    ],
  },
  {
    id: 'client-agency',
    name: 'Agency & Client Confidentiality Pack',
    description: 'NDA codenames, statement-of-work IDs, and client portal markers.',
    terms: ['Client Alpha', 'Project Phoenix', 'SOW-Confidential'],
    rules: [
      { name: 'SOW ID', pattern: '\\bSOW-\\d{3,8}\\b' },
    ],
  },
];

export function normalizeProfiles(profiles, activeProfileId = 'default') {
  const list = Array.isArray(profiles) && profiles.length > 0
    ? profiles
    : [{ id: 'default', name: 'Default Workspace', terms: [], rules: [] }];

  const cleaned = list.map((p, idx) => ({
    id: String(p.id || (idx === 0 ? 'default' : `profile_${idx + 1}`)),
    name: String(p.name || (idx === 0 ? 'Default Workspace' : `Workspace ${idx + 1}`)).slice(0, 40),
    terms: Array.isArray(p.terms) ? p.terms.slice(0, 500) : [],
    rules: Array.isArray(p.rules) ? p.rules.slice(0, 50) : [],
  }));

  const active = cleaned.find((p) => p.id === activeProfileId) ? activeProfileId : cleaned[0].id;
  return { profiles: cleaned, activeProfileId: active };
}

export function buildRedactedBundle(rawText, vault) {
  const { maskedText, count, items } = vault.mask(rawText || '');
  const summary = {};
  for (const item of items) {
    summary[item.type] = (summary[item.type] || 0) + 1;
  }
  return {
    maskedText,
    count,
    summary,
    header: `/* Scrubbed by HushPrompt — Local AI Privacy Firewall Pro — ${count} item(s) masked */\n`,
  };
}
