import type { RecipientDelivery } from '@quillsign/core'
import type { ApiFragment } from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { deliverySchema, sessionSchema, settingsSchema, type EmbeddedSettings } from '../embedded/routes'
import type { EmbeddedSession } from '../embedded/service'

// API description of the ee embedded signing routes (decision platform:openapi; docs/EMBEDDING.md).

const SESSION_FLOW = `Flow: (1) an owner or admin lists the origins allowed to frame signing pages (PUT /api/ee/embedded/settings);
(2) on a draft, mark each signer who signs inside your app as embedded (they get no signing link by email);
(3) send the envelope; (4) when it is the signer's turn and they are in your app, your server creates a session
and loads the returned url in an iframe; (5) the page reports \`ready\`, \`signed\`, \`declined\` or \`error\` to your
page with postMessage (\`{source: "quillsign", protocol: 1, event, envelopeId, recipientId}\`). Treat those as UI
hints and confirm the outcome with GET /api/envelopes/{id} or webhooks.`

export const embeddedFragment: ApiFragment = {
  operations: [
    {
      method: 'get', path: '/api/ee/embedded/settings', tag: 'Embedded signing', auth: 'user',
      summary: 'Get embedded signing settings',
      description: 'Any workspace member; readable without the entitlement.',
      responses: { 200: { json: 'EmbeddedSettings', description: 'Allowed framing origins of the active workspace.' } },
    },
    {
      method: 'put', path: '/api/ee/embedded/settings', tag: 'Embedded signing', auth: 'session', feature: 'embedded_signing',
      summary: 'Set the allowed framing origins',
      description: 'Owner or admin, signed-in browser session only. Replaces the list. Entries are https origins (exact, or `https://*.example.com` for subdomains); `http://localhost` and `http://127.0.0.1` are accepted outside production. Changes also apply to open sessions.',
      body: { json: 'EmbeddedSettingsRequest' },
      responses: { 200: { json: 'EmbeddedSettings', description: 'The saved, normalized list.' } },
      errors: ['forbidden'],
    },
    {
      method: 'put', path: '/api/ee/embedded/envelopes/:id/recipients/:rid', tag: 'Embedded signing', auth: 'user', feature: 'embedded_signing',
      summary: 'Set embedded delivery for a signer',
      description: 'Drafts only, signers only. An embedded signer is not emailed a signing link or reminders; your app opens the signing page through a session. They still receive the completed copy by email.',
      body: { json: 'EmbeddedDeliveryRequest' },
      responses: { 200: { json: 'EmbeddedDelivery', description: 'The recipient\'s delivery method.' } },
      errors: ['forbidden', 'invalid_state'],
    },
    {
      method: 'post', path: '/api/ee/embedded/envelopes/:id/recipients/:rid/sessions', tag: 'Embedded signing', auth: 'user', feature: 'embedded_signing',
      summary: 'Create an embedded signing session',
      description: `API key only (browser sessions get 403). The envelope must be sent and it must be the signer's turn. Returns a URL to load in an iframe on your page. Open it before openBy; the first open starts a session of sessionSeconds, capped by the envelope's expiry, after which you create a new one. The URL is a bearer credential: give it only to the signer's browser and do not log it. Your app vouches for the signer's identity (recorded in the audit trail), so access codes and SMS verification are not asked. A recipient who was emailed is switched to embedded and their emailed links stop working.\n\n${SESSION_FLOW}`,
      body: { json: 'EmbeddedSessionRequest' },
      responses: { 201: { json: 'EmbeddedSession', description: 'The session and its URL.' } },
      errors: ['forbidden', 'invalid_state', 'not_your_turn', 'token_expired'],
    },
    {
      method: 'delete', path: '/api/ee/embedded/sessions/:sessionId', tag: 'Embedded signing', auth: 'user', feature: 'embedded_signing',
      summary: 'Revoke an embedded signing session',
      description: 'The session URL stops working at once. Idempotent. Viewers cannot revoke.',
      params: { sessionId: { description: 'Embedded session id (ems_…).' } },
      responses: { 204: { empty: 'Revoked.' } },
      errors: ['forbidden'],
    },
  ],
  requestSchemas: {
    EmbeddedSettingsRequest: settingsSchema,
    EmbeddedDeliveryRequest: deliverySchema,
    EmbeddedSessionRequest: sessionSchema,
  },
  responseSchemas: {
    EmbeddedSettings: z.object({
      allowedOrigins: z.array(z.string()),
      maxAllowedOrigins: z.number().int(),
    }) satisfies z.ZodType<EmbeddedSettings>,
    EmbeddedDelivery: z.object({
      recipientId: z.string(),
      delivery: z.enum(['email', 'embedded']),
    }) satisfies z.ZodType<{ recipientId: string; delivery: RecipientDelivery }>,
    EmbeddedSession: z.object({
      sessionId: z.string().meta({ description: 'ems_…; use it to revoke the session.' }),
      url: z.string().meta({ description: 'Signing page URL to load in the iframe. Secret.' }),
      envelopeId: z.string(),
      recipientId: z.string(),
      openBy: z.string().meta({ format: 'date-time', description: 'Deadline for the first open.' }),
      sessionSeconds: z.number().int().meta({ description: 'How long the session lasts once opened.' }),
      frameOrigins: z.array(z.string()).meta({ description: 'Origins allowed to frame the page. Empty: it can only be opened top-level.' }),
    }) satisfies z.ZodType<EmbeddedSession>,
  },
}
