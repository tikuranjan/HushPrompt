// src/polar-config.js
// Fill these in from your Polar dashboard before a release. See POLAR-SETUP.md.
// `npm run release-check` fails while any REPLACE placeholder is still present.

export const POLAR_API_BASE = 'https://api.polar.sh/v1/customer-portal';
export const POLAR_API_VERSION = '2026-10';
export const POLAR_ORG_ID = 'REPLACE_WITH_POLAR_ORGANIZATION_ID';
export const APP_LABEL = 'HushPrompt 0.14.0';

// Map your Polar Lifetime ($5 one-time) license-key benefit ID to the lifetime plan.
export const BENEFIT_PLANS = {
  'REPLACE_LIFETIME_BENEFIT_ID': 'lifetime',
};

// Polar checkout link for the $5 one-time Lifetime plan.
export const CHECKOUT_LINKS = {
  lifetime: 'https://buy.polar.sh/REPLACE_LIFETIME',
};
