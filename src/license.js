// src/license.js
// Plan definitions for HushPrompt (Free + $5 one-time Lifetime).
// Plan access is decided by src/entitlement.js against Polar, not by this file.

import { CHECKOUT_LINKS } from './polar-config.js';

export const CHECKOUT_CONFIG = {
  pricingUrl: 'https://hushprompt.in/pricing',
  checkoutUrls: { ...CHECKOUT_LINKS },
};

export const PLANS = {
  free: {
    id: 'free',
    label: 'Free',
    priceLabel: '$0',
    maxCustomTerms: 25,
    maxCustomRules: 5,
    maxProfiles: 1,
    rulePacks: false,
    logScrubber: false,
    teamPolicy: false,
    checkoutUrl: null,
  },
  lifetime: {
    id: 'lifetime',
    label: 'Lifetime',
    priceLabel: '$5 one-time',
    maxCustomTerms: 500,
    maxCustomRules: 50,
    maxProfiles: 10,
    rulePacks: true,
    logScrubber: true,
    teamPolicy: false,
    checkoutUrl: CHECKOUT_CONFIG.checkoutUrls.lifetime,
  },
};

export function getPlanConfig(planId) {
  return PLANS[planId] || PLANS.free;
}

export function getCheckoutUrl(planId) {
  const cfg = getPlanConfig(planId);
  return cfg.checkoutUrl || CHECKOUT_CONFIG.pricingUrl;
}

export function isProPlan(planId) {
  return planId === 'lifetime';
}

// Format check only. It never grants access: keys are accepted only after Polar validates them.
export function validateLicenseKey(rawKey) {
  const key = String(rawKey || '').trim().toUpperCase();
  if (!/^LAPF-LIFE-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key)) {
    return { valid: false, error: 'Enter the license key from your purchase email.' };
  }
  return { valid: true, plan: 'lifetime', key };
}
