// src/entitlement.js
// Paid-plan checks against Polar's public customer-portal license API.
// Sends only the license key, the organisation ID, an activation ID and a device label.
// Never sends prompts, masked values or settings.

import { POLAR_ORG_ID, POLAR_API_BASE, POLAR_API_VERSION, APP_LABEL, BENEFIT_PLANS } from './polar-config.js';

export const REVALIDATE_AFTER_MS = 7 * 24 * 60 * 60 * 1000; // re-check with Polar at most once a week
export const OFFLINE_GRACE_MS = 14 * 24 * 60 * 60 * 1000;    // keep a paid plan offline for up to 14 days
const TEMPORARY_ERRORS = new Set(['network', 'server', 'rejected']);

export class LicenseError extends Error {
  constructor(code, message, status) {
    super(message);
    this.status = status;
    this.name = 'LicenseError';
    this.code = code;
  }
}

export function normaliseKey(raw) {
  const key = String(raw || '').trim();
  if (key.length < 8 || key.length > 200 || /\s/.test(key)) {
    throw new LicenseError('bad_format', 'Enter the license key from your purchase email.');
  }
  return key;
}

export function createLicenseApi(options = {}) {
  const {
    fetchFn = (...args) => fetch(...args),
    orgId = POLAR_ORG_ID,
    apiBase = POLAR_API_BASE,
    version = POLAR_API_VERSION,
    label = APP_LABEL,
    benefitPlans = BENEFIT_PLANS,
    now = () => Date.now(),
  } = options;

  function ensureConfigured() {
    if (!orgId || orgId.startsWith('REPLACE')) {
      throw new LicenseError('not_configured', 'Licensing is not configured in this build.');
    }
  }

  async function post(path, body) {
    ensureConfigured();
    let resp;
    try {
      resp = await fetchFn(`${apiBase}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Polar-Version': version },
        body: JSON.stringify(body),
        credentials: 'omit',
      });
    } catch (_) {
      throw new LicenseError('network', 'Could not reach the licensing server. Check your connection and try again.');
    }
    if (resp.status === 204) return null;
    if (resp.status === 404) {
      throw new LicenseError('invalid', 'This key is not active. It may be revoked, expired, or mistyped.');
    }
    if (resp.status >= 500) {
      throw new LicenseError('server', `Licensing server error (${resp.status}). Try again later.`, resp.status);
    }
    if (!resp.ok) {
      throw new LicenseError('rejected', `The licensing server rejected the request (${resp.status}).`, resp.status);
    }
    return resp.json();
  }

  const validate = (key, activationId) => post('/license-keys/validate', {
    key,
    organization_id: orgId,
    ...(activationId ? { activation_id: activationId } : {}),
  });

  function planForBenefit(benefitId) {
    return Object.prototype.hasOwnProperty.call(benefitPlans, benefitId) ? benefitPlans[benefitId] : null;
  }

  // Check a key the user typed in. Returns the entitlement to store.
  async function activate(rawKey) {
    const key = normaliseKey(rawKey);
    const info = await validate(key);
    const plan = planForBenefit(info.benefit_id);
    if (!plan) throw new LicenseError('wrong_product', 'This key is not for a HushPrompt plan.');

    let activationId = null;
    if (info.limit_activations !== null && info.limit_activations !== undefined) {
      const activation = await post('/license-keys/activate', { key, organization_id: orgId, label });
      activationId = activation.id;
      await validate(key, activationId); // confirm the activation is accepted
    }

    return {
      key,
      activationId,
      plan,
      benefitId: info.benefit_id,
      validatedAt: now(),
      expiresAt: info.expires_at || null,
    };
  }

  // Re-check a stored entitlement with Polar.
  async function refresh(ent) {
    try {
      const info = await validate(ent.key, ent.activationId || undefined);
      const plan = planForBenefit(info.benefit_id);
      if (!plan) return { plan: 'free', entitlement: null, status: 'wrong_product' };
      const entitlement = {
        ...ent,
        plan,
        benefitId: info.benefit_id,
        validatedAt: now(),
        expiresAt: info.expires_at || null,
      };
      return { plan, entitlement, status: 'valid' };
    } catch (err) {
      if (err instanceof LicenseError && err.code === 'not_configured') throw err;
      if (err instanceof LicenseError && TEMPORARY_ERRORS.has(err.code)) {
        if (now() - ent.validatedAt <= OFFLINE_GRACE_MS) {
          return { plan: ent.plan, entitlement: ent, status: 'offline_grace' };
        }
        return { plan: 'free', entitlement: ent, status: 'offline_expired' };
      }
      // Revoked, expired, cancelled, or otherwise rejected by Polar: the paid plan ends.
      return { plan: 'free', entitlement: null, status: 'invalid' };
    }
  }

  // Use the cached result if it is recent, otherwise ask Polar.
  async function resolvePlan(ent) {
    if (!ent || !ent.key) return { plan: 'free', entitlement: null, status: 'none' };
    if (ent.plan && now() - ent.validatedAt < REVALIDATE_AFTER_MS) {
      return { plan: ent.plan, entitlement: ent, status: 'cached' };
    }
    return refresh(ent);
  }

  // Free this browser's activation slot. Keeps the entitlement if the request fails, so the user can retry.
  async function deactivate(ent) {
    if (ent && ent.activationId) {
      await post('/license-keys/deactivate', {
        key: ent.key,
        organization_id: orgId,
        activation_id: ent.activationId,
      });
    }
    return { plan: 'free', entitlement: null, status: 'deactivated' };
  }

  return { activate, refresh, resolvePlan, deactivate, planForBenefit };
}
