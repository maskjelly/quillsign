// The three public legal routes (decision executive:legal-docs). Cloud mode only in navigation (footer,
// signup): these are Quillsign Cloud's documents, not a self-hosted operator's.
export const LEGAL_LINKS = [
  { to: '/terms', label: 'Terms of service' },
  { to: '/privacy', label: 'Privacy policy' },
  { to: '/esign-disclosure', label: 'Electronic signature disclosure' },
] as const
