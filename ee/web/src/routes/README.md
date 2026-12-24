# ee web routes

Each `*.tsx` file here becomes a signed-in route in the web app (loaded by
`apps/web/src/app/ee.ts` through `import.meta.glob`, so deleting `ee/` leaves the community build intact).

A route module exports:

```tsx
export const path = '/settings/branding'            // absolute path
export const nav = { label: 'Branding', section: 'settings' } // optional
export default function BrandingSettings() { … }
```

Community UI never imports from here; it shows locked features with `<FeatureGate>`.
