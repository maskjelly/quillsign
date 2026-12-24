import type { PutReminderSettingsRequest, ReminderSchedule, ReminderSettings } from '@quillsign/core'
import { and, count, eq, gte, inArray } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { invalidState } from '../../platform/errors'
import { users } from '../auth/schema'
import { loadRecipients, type EnvelopeRow } from '../envelopes/load'
import { iso } from '../envelopes/serialize'
import { nextReminderAt, settingsFromRow } from './schedule'
import { envelopeReminderSettings, reminderSends } from './schema'

// Reminder settings per envelope (GET/PUT /api/envelopes/:id/reminders) and the per-signer schedule view.

export async function loadSettings(db: Db | Tx, envelopeId: string): Promise<ReminderSettings> {
  const [row] = await db.select().from(envelopeReminderSettings).where(eq(envelopeReminderSettings.envelopeId, envelopeId)).limit(1)
  return settingsFromRow(row)
}

/** Automatic reminders sent so far, per recipient id. */
export async function automaticCounts(db: Db | Tx, recipientIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  if (recipientIds.length === 0) return map
  const rows = await db
    .select({ recipientId: reminderSends.recipientId, n: count() })
    .from(reminderSends)
    .where(inArray(reminderSends.recipientId, recipientIds))
    .groupBy(reminderSends.recipientId)
  for (const r of rows) map.set(r.recipientId, r.n)
  return map
}

export async function senderEmail(db: Db | Tx, env: EnvelopeRow): Promise<string | null> {
  const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, env.createdBy)).limit(1)
  return u?.email ?? null
}

export async function reminderSchedule(deps: Deps, env: EnvelopeRow): Promise<ReminderSchedule> {
  const settings = await loadSettings(deps.db, env.id)
  const all = await loadRecipients(deps.db, env.id)
  const signers = all.filter((r) => r.role === 'signer')
  const counts = await automaticCounts(deps.db, signers.map((r) => r.id))
  const sender = await senderEmail(deps.db, env)
  return {
    settings,
    recipients: signers.map((r) => {
      const automaticSent = counts.get(r.id) ?? 0
      const next = nextReminderAt({ settings, envelope: env, senderEmail: sender, recipient: r, all, automaticSent })
      return { recipientId: r.id, automaticSent, lastRemindedAt: iso(r.lastRemindedAt), nextReminderAt: iso(next) }
    }),
  }
}

/** Upsert settings; allowed while the envelope is a draft or out for signature. */
export async function putSettings(deps: Deps, env: EnvelopeRow, input: PutReminderSettingsRequest): Promise<void> {
  if (env.status !== 'draft' && env.status !== 'sent') {
    throw invalidState('Reminders can only be changed while the envelope is a draft or out for signature.')
  }
  const now = deps.clock()
  const values = {
    enabled: input.enabled,
    firstAfterDays: input.firstAfterDays,
    repeatEveryDays: input.repeatEveryDays,
    maxReminders: input.maxReminders,
    updatedAt: now,
  }
  await deps.db
    .insert(envelopeReminderSettings)
    .values({ envelopeId: env.id, ...values, createdAt: now })
    .onConflictDoUpdate({ target: envelopeReminderSettings.envelopeId, set: values })
}

/** Automatic reminders sent to `email` since `since` (any envelope). */
export async function sentToEmailSince(db: Db | Tx, email: string, since: Date): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(reminderSends)
    .where(and(eq(reminderSends.email, email), gte(reminderSends.sentAt, since)))
  return row?.n ?? 0
}
