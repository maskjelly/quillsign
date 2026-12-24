import type { AppEnv, Deps } from '@quillsign/server/plugin-api'
import type { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { selectSmsSender, type SmsSender } from './adapter'
import { loadSmsCreditConfig } from './credits'
import { smsSenderRoutes, smsSignerRoutes, smsUsageRoutes } from './routes'
import { smsCodes, smsRecipients, smsSessions, smsUsage } from './schema'
import { createSmsRequiredHook, createSmsVerificationHook, SMS_COOKIE, type SmsRuntime } from './service'

// SMS one-time-code verification for signers (task #109). See ./routes.ts for the API and ee/server/README.md for env.

export const smsSchema = { smsRecipients, smsCodes, smsSessions, smsUsage }

export interface SmsOptions {
  env: Record<string, string | undefined>
  fetch?: typeof fetch
  /** Tests: replace the provider selected from env (null = no provider). */
  sender?: SmsSender | null
}

export function registerSms(app: Hono<AppEnv>, deps: Deps, opts: SmsOptions): SmsRuntime {
  let sender: SmsSender | null
  if (opts.sender !== undefined) sender = opts.sender
  else {
    const choice = selectSmsSender({ env: opts.env, nodeEnv: deps.config.nodeEnv, dataDir: deps.config.dataDir, clock: deps.clock, fetch: opts.fetch })
    sender = choice.sender
    if (!sender && choice.reason) deps.log.warn('SMS verification unavailable', { reason: choice.reason })
  }
  const rt: SmsRuntime = { deps, sender, credits: loadSmsCreditConfig(opts.env) }

  const hook = createSmsVerificationHook(rt)
  deps.hooks.signerVerification = (c, input) => hook(getCookie(c, SMS_COOKIE), input)
  deps.hooks.recipientVerificationRequired = createSmsRequiredHook(rt)

  app.route('/api/ee/envelopes', smsSenderRoutes(rt))
  app.route('/api/ee/sms', smsUsageRoutes(rt))
  app.route('/api/sign', smsSignerRoutes(rt))
  deps.log.info('sms verification', { provider: sender?.name ?? 'off' })
  return rt
}
