// src/polar-config.js
// Fill these in from your Polar dashboard before a release. See POLAR-SETUP.md.
// `npm run release-check` fails while any REPLACE placeholder is still present.

export const POLAR_API_BASE = 'https://api.polar.sh/v1/customer-portal';
export const POLAR_API_VERSION = '2026-10';
export const POLAR_ORG_ID = '177add4d-bf96-4a53-832d-e25fa0ae775a';
export const APP_LABEL = 'HushPrompt 0.15.0';

// Map your Polar Lifetime ($5 one-time) license-key benefit ID to the lifetime plan.
export const BENEFIT_PLANS = {
  '0fa05342-ba27-4f68-a53d-d166e9a6f697': 'lifetime',
};

// Polar checkout link for the $5 one-time Lifetime plan.
export const CHECKOUT_LINKS = {
  lifetime: 'https://buy.polar.sh/polar_cl_z7EMQcHnuVoyGGdQdKeShtIIfddrVUuG9JTVU3yugRC',
};
