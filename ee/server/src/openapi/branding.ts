import type { ApiFragment } from '@quillsign/server/plugin-api'

// API description of ee branding, plan administration and billing (docs/ARCHITECTURE.md §10.7, §10.9).
// Request/response names refer to community components (apps/server/src/modules/openapi/components).

export const brandingFragment: ApiFragment = {
  operations: [
    {
      method: 'get', path: '/api/ee/branding', tag: 'Branding', auth: 'user',
      summary: 'Get workspace branding',
      description: 'Readable without the entitlement so settings can preview it.',
      responses: { 200: { json: 'Branding', description: 'Branding (nulls when unset).' } },
    },
    {
      method: 'put', path: '/api/ee/branding', tag: 'Branding', auth: 'user', feature: 'branding',
      summary: 'Set the accent colour',
      description: 'Owner or admin. The colour must have at least 4.5:1 contrast on white.',
      body: { json: 'UpdateBrandingRequest' },
      responses: { 200: { json: 'Branding', description: 'Updated branding.' } },
      errors: ['forbidden'],
    },
    {
      method: 'post', path: '/api/ee/branding/logo', tag: 'Branding', auth: 'user', feature: 'branding',
      summary: 'Upload a logo',
      body: { multipart: { field: 'file', accept: ['image/png', 'image/jpeg'], description: 'PNG or JPEG, at most 1 MB. SVG is rejected.' } },
      responses: { 200: { json: 'Branding', description: 'Updated branding.' } },
      errors: ['forbidden', 'payload_too_large', 'unsupported_media_type'],
    },
    {
      method: 'delete', path: '/api/ee/branding/logo', tag: 'Branding', auth: 'user', feature: 'branding',
      summary: 'Remove the logo',
      responses: { 200: { json: 'Branding', description: 'Updated branding.' } },
      errors: ['forbidden'],
    },
    {
      method: 'get', path: '/api/branding/:workspaceId/logo', tag: 'Branding', auth: 'public',
      summary: 'Get a workspace logo',
      description: 'Public so emails and signer pages can show it; served only while the workspace holds the branding entitlement.',
      params: { workspaceId: { description: 'Workspace id.' } },
      responses: { 200: { image: 'The logo (image/png or image/jpeg).' } },
    },
    {
      method: 'put', path: '/api/ee/admin/workspaces/:id/plan', tag: 'Administration', auth: 'admin',
      summary: 'Assign a plan (instance admin)',
      description: 'Manual plan assignment for cloud operators.',
      params: { id: { description: 'Workspace id.' } },
      body: { json: 'AssignPlanRequest' },
      responses: { 200: { json: 'Entitlements', description: 'Entitlements after the change.' } },
      errors: ['forbidden'],
    },
    {
      method: 'post', path: '/api/ee/billing/checkout', tag: 'Billing', auth: 'session', cloudOnly: true,
      summary: 'Start a checkout',
      hidden: 'Web-app only: redirects the owner to the payment provider.',
      responses: { 200: { jsonInline: { type: 'object' }, description: 'Checkout session.' } },
    },
    {
      method: 'post', path: '/api/ee/billing/webhook', tag: 'Billing', auth: 'provider', cloudOnly: true,
      summary: 'Payment provider webhook',
      hidden: 'Called by the payment provider, verified by its signature header; not for integrations.',
      responses: { 200: { empty: 'Accepted.' } },
    },
  ],
}
