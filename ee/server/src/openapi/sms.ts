import type { SmsRecipientSetting, SmsSendResponse, SmsUsage, SmsVerificationList, SmsVerificationView } from '@quillsign/core'
import type { ApiFragment } from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { putSchema, verifySchema } from '../sms/routes'

// API description of the ee SMS verification routes (decision platform:openapi).

const SIGNER_ERRORS = ['token_invalid', 'token_expired', 'envelope_closed', 'access_code_required', 'not_found', 'csrf_failed', 'rate_limited'] as const

const SIGNER_ONLY = 'Called by the Quillsign signing page: the request must be same-origin. If the signer also has an access code, it must be entered first.'

const recipientParams = { recipientId: { description: 'Recipient id (a signer of this envelope).' } }

export const smsFragment: ApiFragment = {
  operations: [
    {
      method: 'get', path: '/api/ee/envelopes/:id/sms-verification', tag: 'SMS verification', auth: 'user',
      summary: 'List recipients that require SMS verification',
      description: 'Phone numbers are masked. available is false when the server has no SMS provider.',
      responses: { 200: { json: 'SmsVerificationList', description: 'Settings for this envelope.' } },
      errors: ['forbidden'],
    },
    {
      method: 'put', path: '/api/ee/envelopes/:id/sms-verification/:recipientId', tag: 'SMS verification', auth: 'user', feature: 'sms_verification',
      summary: 'Require SMS verification for a signer',
      description: 'The signer must enter a code texted to this number before seeing the documents. Draft or sent envelopes, signers who have not finished. Every save resets earlier codes, verified browsers, limits and lockout. Not asked in embedded signing sessions.',
      params: recipientParams,
      body: { json: 'SmsPutRecipientRequest' },
      responses: { 200: { json: 'SmsRecipientSetting', description: 'The saved setting.' } },
      errors: ['forbidden', 'invalid_state'],
    },
    {
      method: 'delete', path: '/api/ee/envelopes/:id/sms-verification/:recipientId', tag: 'SMS verification', auth: 'user',
      summary: 'Remove SMS verification from a signer',
      description: 'Allowed without the entitlement.',
      params: recipientParams,
      responses: { 204: { empty: 'Removed.' } },
      errors: ['forbidden', 'invalid_state', 'validation_failed'],
    },
    {
      method: 'get', path: '/api/ee/sms/usage', tag: 'SMS verification', auth: 'user',
      summary: 'Get SMS usage this month',
      description: 'Messages sent by the active workspace in the current UTC month.',
      responses: { 200: { json: 'SmsUsage', description: 'Usage and limits.' } },
    },
    {
      method: 'post', path: '/api/sign/:token/sms/send', tag: 'SMS verification', auth: 'token',
      summary: 'Text a verification code to the signer',
      description: `${SIGNER_ONLY} The 6-digit code is valid for 10 minutes and replaces any earlier one. At most one per 60 seconds and 5 per 24 hours (429 with Retry-After). Does nothing if this browser is already verified.`,
      body: 'none',
      responses: { 200: { json: 'SmsSendResponse', description: 'Verification state.' } },
      errors: [...SIGNER_ERRORS, 'invalid_state', 'quota_exceeded', 'verification_locked', 'internal'],
    },
    {
      method: 'post', path: '/api/sign/:token/sms/verify', tag: 'SMS verification', auth: 'token',
      summary: 'Verify the texted code',
      description: `${SIGNER_ONLY} On success sets the qs_signer_sms cookie (12 hours). A wrong code returns verification_required with details.attemptsLeft and details.codeBurned (5 wrong entries burn a code); 10 wrong entries lock the recipient until the sender saves the number again. An expired or replaced code returns invalid_state.`,
      body: { json: 'SmsVerifyRequest' },
      responses: { 200: { json: 'SignerView', description: 'The unlocked signer view.' } },
      errors: [...SIGNER_ERRORS, 'invalid_state', 'verification_required', 'verification_locked'],
    },
  ],
  requestSchemas: {
    SmsPutRecipientRequest: putSchema,
    SmsVerifyRequest: verifySchema,
  },
  responseSchemas: responseSchemas(),
}

function responseSchemas() {
  const setting = z.object({
    recipientId: z.string(),
    phoneMasked: z.string().meta({ description: 'For example "+1 ••••••0123".' }),
    verifiedAt: z.string().meta({ format: 'date-time' }).nullable().meta({ description: 'Last successful verification.' }),
    locked: z.boolean().meta({ description: 'Too many wrong codes; save the number again to unlock.' }),
  }) satisfies z.ZodType<SmsRecipientSetting>
  // Reference to the community component (components/responses.ts).
  const view = z.custom<SmsVerificationView>().meta({ $ref: '#/components/schemas/SmsVerificationView' })

  return {
    SmsRecipientSetting: setting,
    SmsVerificationList: z.object({
      available: z.boolean().meta({ description: 'false when no SMS provider is configured.' }),
      items: z.array(setting),
    }) satisfies z.ZodType<SmsVerificationList>,
    SmsUsage: z.object({
      period: z.string().meta({ description: 'YYYY-MM (UTC).' }),
      included: z.number().int().nullable().meta({ description: 'Plan credits this month; null = not metered.' }),
      used: z.number().int(),
      overage: z.number().int().meta({ description: 'Messages beyond the included credits (billed).' }),
      hardCap: z.number().int().nullable().meta({ description: 'Nothing more is sent beyond this; null = no cap.' }),
    }) satisfies z.ZodType<SmsUsage>,
    SmsSendResponse: z.object({ verification: view }) satisfies z.ZodType<SmsSendResponse>,
  }
}
