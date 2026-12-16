// tests/run-tests.mjs
// Run with: node tests/run-tests.mjs

import assert from 'node:assert/strict';
import { detectSecrets, validateRule, normaliseRules } from '../src/detectors.js';
import { SessionVault } from '../src/vault.js';

console.log('Running Local AI Privacy Firewall test suite...\n');

// Test 1: Built-in secret detection & overlap resolution
{
  const samplePrompt = [
    'Deploy debug log:',
    'AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE',
    'OPENAI_API_KEY="sk-proj-abc123XYZ9876543210defghij"',
    'DB_URL=postgres://admin:S3cr3tPass!@10.24.8.15:5432/prod_db',
    'Contact on-call: sarah.connor@cyberdyne.io or +1 (415) 890-4321',
    'Auth header: Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
  ].join('\n');

  const matches = detectSecrets(samplePrompt);
  const types = matches.map((m) => m.type);

  assert.deepEqual(types, [
    'AWS_KEY',
    'API_TOKEN',
    'CONN_STRING',
    'EMAIL',
    'PHONE',
    'JWT',
  ]);
  console.log('✔ Test 1 passed: Built-in detectors & overlap resolution');
}

// Test 2: False-positive resistance
{
  const safePrompt = [
    'We upgraded react from v18.2.0 to 19.0.1 on 2026-12-16.',
    'Set API_KEY=your_api_key_here and DEBUG=false in local config.',
    'The loop runs 100 times with threshold 0.95.',
  ].join('\n');

  const matches = detectSecrets(safePrompt);
  assert.equal(matches.length, 0, `Expected 0 false positives, got: ${JSON.stringify(matches)}`);
  console.log('✔ Test 2 passed: False-positive resistance');
}

// Test 3: Round-trip mask -> unmask fidelity with duplicate secrets & custom terms
{
  const vault = new SessionVault();
  vault.setCustomTerms(['Project Titan', 'Acme Holdings']);

  const original = [
    'Hi team at Acme Holdings,',
    'Please rotate sk-proj-abc123XYZ9876543210defghij before Project Titan launches.',
    'Repeat key check: sk-proj-abc123XYZ9876543210defghij is used by ops@acme.com.',
  ].join('\n');

  const { maskedText, count } = vault.mask(original);
  assert.equal(count, 5);
  assert.ok(!maskedText.includes('Acme Holdings'));
  assert.ok(!maskedText.includes('Project Titan'));
  assert.ok(!maskedText.includes('sk-proj-abc123XYZ9876543210defghij'));
  assert.ok(!maskedText.includes('ops@acme.com'));

  // Duplicate secret must map to the exact same token ([[MASK_API_TOKEN_1]])
  const tokenOccurrences = maskedText.match(/\[\[MASK_API_TOKEN_1\]\]/g) || [];
  assert.equal(tokenOccurrences.length, 2);

  // Simulated AI response referencing the tokens
  const aiReply = 'I reviewed [[MASK_CUSTOM_2]] and rotated [[MASK_API_TOKEN_1]] for [[MASK_EMAIL_1]] on [[MASK_CUSTOM_1]].';
  const restoredReply = vault.unmask(aiReply);

  assert.equal(
    restoredReply,
    'I reviewed Acme Holdings and rotated sk-proj-abc123XYZ9876543210defghij for ops@acme.com on Project Titan.'
  );

  // Exact full-prompt round trip
  assert.equal(vault.unmask(maskedText), original);
  console.log('✔ Test 3 passed: Exact round-trip fidelity & duplicate token reuse');
}

// Test 4: Streaming partial-token boundary checks
{
  const vault = new SessionVault();
  assert.equal(vault.hasPartialTokenAtEnd('Checking key [['), true);
  assert.equal(vault.hasPartialTokenAtEnd('Checking key [[MASK_API_'), true);
  assert.equal(vault.hasPartialTokenAtEnd('Checking key [[MASK_API_TOKEN_1]'), true);
  assert.equal(vault.hasPartialTokenAtEnd('Checking key [[MASK_API_TOKEN_1]]'), false);
  assert.equal(vault.hasPartialTokenAtEnd('Normal text without brackets'), false);
  console.log('✔ Test 4 passed: Streaming partial-token boundary checks');
}

// Test 5: Case-insensitive env-style secrets
{
  const lower = detectSecrets('db_password=hunter22secret and api_key=abcdef123456');
  assert.deepEqual(lower.map((m) => m.type), ['ENV_SECRET', 'ENV_SECRET']);
  assert.equal(lower[0].value, 'hunter22secret');
  assert.equal(lower[1].value, 'abcdef123456');
  console.log('✔ Test 5 passed: Lowercase env-style secrets detected');
}

// Test 6: Phone pattern tightening (real numbers match, ID-like digit groups do not)
{
  assert.deepEqual(detectSecrets('call 415-890-4321').map((m) => m.type), ['PHONE']);
  assert.deepEqual(detectSecrets('ref 1234-5678-9012').map((m) => m.type), []);
  console.log('✔ Test 6 passed: Phone pattern tightening');
}

// Test 7: Per-item exclusion leaves the excluded value untouched
{
  const vault = new SessionVault();
  const text = 'mail ops@acme.com and key AKIAIOSFODNN7EXAMPLE';
  const { maskedText, count } = vault.mask(text, new Set(['ops@acme.com']));
  assert.equal(count, 1);
  assert.ok(maskedText.includes('ops@acme.com'));
  assert.ok(!maskedText.includes('AKIAIOSFODNN7EXAMPLE'));
  console.log('✔ Test 7 passed: Per-item exclusion');
}

// Test 8: Session allowlist ("Always allow") is honored by mask()
{
  const vault = new SessionVault();
  vault.allow('AKIAIOSFODNN7EXAMPLE');
  const text = 'example key AKIAIOSFODNN7EXAMPLE';
  const { maskedText, count } = vault.mask(text);
  assert.equal(count, 0);
  assert.equal(maskedText, text);
  console.log('✔ Test 8 passed: Session allowlist');
}

// Test 9: Self-test canary values are detected and masked by the same pipeline
{
  const canary = 'key sk-proj-testCanary998877665544332211 contact canary.tester@example.test';
  const types = detectSecrets(canary).map((m) => m.type);
  assert.ok(types.includes('API_TOKEN') && types.includes('EMAIL'));
  const { maskedText, count } = new SessionVault().mask(canary);
  assert.equal(count, 2);
  assert.ok(!maskedText.includes('testCanary'));
  console.log('✔ Test 9 passed: Self-test canaries');
}

// Test 10: Custom terms are normalised (no single characters, de-duplicated, capped)
{
  const vault = new SessionVault();
  vault.setCustomTerms(['a', 'Acme', ' Acme ', 'Project Titan', '']);
  assert.deepEqual(vault.customTerms, ['Acme', 'Project Titan']);
  const big = Array.from({ length: 600 }, (_, i) => `term${i}`);
  vault.setCustomTerms(big);
  assert.equal(vault.customTerms.length, 500);
  console.log('✔ Test 10 passed: Custom term normalisation');
}

// Test 11: Custom rules are validated, safe, and mask matches
{
  assert.equal(validateRule({ name: 'Ticket', pattern: 'INT-\\d{6}' }).ok, true);
  assert.equal(validateRule({ name: 'Bad', pattern: '(a+)+$' }).ok, false, 'nested quantifier must be rejected');
  assert.equal(validateRule({ name: 'Empty', pattern: 'x*' }).ok, false, 'empty-matching pattern must be rejected');
  assert.equal(validateRule({ name: 'Bad', pattern: '([unclosed' }).ok, false);
  assert.equal(validateRule({ name: '!!!', pattern: 'abc' }).ok, false, 'name needs letters or numbers');
  assert.equal(validateRule({ name: 'x'.repeat(41), pattern: 'abc' }).ok, false);

  const rule = validateRule({ name: 'Ticket ID', pattern: 'INT-\\d{6}' });
  assert.equal(rule.type, 'CUSTOM_RULE_TICKET_ID');
  const matches = detectSecrets('see INT-123456 and INT-654321', [], [rule]);
  assert.deepEqual(matches.map((m) => m.value), ['INT-123456', 'INT-654321']);
  assert.equal(normaliseRules([{ name: 'A', pattern: 'a+' }, { name: 'B', pattern: '(x+)+' }]).length, 1);
  console.log('✔ Test 11 passed: Custom detector rules');
}

// Test 12: Vault applies custom rules during masking and detection
{
  const vault = new SessionVault();
  vault.setCustomRules([{ name: 'Ticket ID', pattern: 'INT-\\d{6}' }]);
  const text = 'escalate INT-123456 today';
  assert.equal(vault.detect(text).length, 1);
  const { maskedText, count } = vault.mask(text);
  assert.equal(count, 1);
  assert.ok(!maskedText.includes('INT-123456'));
  console.log('✔ Test 12 passed: Vault applies custom rules');
}

// Test 13: Preview matches mask output and does not change session state
{
  const vault = new SessionVault();
  vault.setCustomTerms(['Project Titan']);
  const text = 'key sk-proj-abc123XYZ9876543210defghij for ops@acme.com about Project Titan';
  const before = JSON.stringify(vault.getStats());
  const preview = vault.previewMask(text);
  assert.equal(JSON.stringify(vault.getStats()), before, 'preview must not change stats');
  assert.equal(vault.rawToToken.size, 0, 'preview must not store tokens');
  const { maskedText } = vault.mask(text);
  assert.equal(preview, maskedText, 'preview must equal the text that mask() sends');
  console.log('✔ Test 13 passed: Non-mutating masked preview');
}


// Test 14: Lifetime ($5 one-time) plan, license keys, rule packs, and log scrubber
{
  const { getPlanConfig, isProPlan, validateLicenseKey } = await import('../src/license.js');
  const { RULE_PACKS, buildRedactedBundle } = await import('../src/pro-packs.js');

  assert.equal(getPlanConfig('free').maxCustomTerms, 25);
  assert.equal(getPlanConfig('lifetime').priceLabel, '$5 one-time');
  assert.equal(isProPlan('free'), false);
  assert.equal(isProPlan('lifetime'), true);

  assert.equal(validateLicenseKey('lapf-life-a1b2-c3d4').valid, true);
  assert.equal(validateLicenseKey('lapf-life-a1b2-c3d4').plan, 'lifetime');
  assert.equal(validateLicenseKey('bad-key').valid, false);

  assert.ok(RULE_PACKS.length >= 3);
  const v = new SessionVault();
  const sampleLog = '2026-12-16 ERROR key=sk-proj-abc123XYZ9876543210defghij user=dev@corp.io';
  const bundle = buildRedactedBundle(sampleLog, v);
  assert.equal(bundle.count, 2);
  assert.ok(!bundle.maskedText.includes('sk-proj-abc123XYZ9876543210defghij'));
  assert.ok(!bundle.maskedText.includes('dev@corp.io'));
  console.log('✔ Test 14 passed: Subscription plans, license validation, rule packs & log scrubber');
}

console.log('\nAll tests passed successfully!');
