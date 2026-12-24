import { newId } from '@quillsign/core'
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Job } from '../../platform/jobs'
import { NO_REQUEST, recordEvent, runInTx, SYSTEM_ACTOR } from '../audit/service'
import { users } from '../auth/schema'
import { getEnvelopeRow, loadRecipients } from '../envelopes/load'
import { runAfterCommit, signMailTask, type AfterCommit } from '../envelopes/routing'
import { envelopes, recipients } from '../envelopes/schema'
import { issueSigningToken } from '../signing/tokens'
import { DAY_MS, MAX_AUTOMATIC_PER_EMAIL_PER_DAY, nextReminderAt } from './schedule'
import { envelopeReminderSettings, reminderSends } from './schema'
import { automaticCounts, loadSettings, sentToEmailSince } from './service'

// Automatic reminder job (task #24). Every 10 minutes: find signers whose next automatic reminder is due
// (cheap SQL prefilter), then re-check each one inside its own transaction with the pure rules in
// schedule.ts and send it like a manual reminder: extra signing token, `reminder` mail after commit,
// audit `recipient.reminded` by the system actor with data.automatic = true.
// Safe to run concurrently / on several instances: the recipients.last_reminded_at compare-and-set
// lets exactly one run send a given reminder.

export const REMINDER_JOB_EVERY_MS = 10 * 60 * 1000
const BATCH = 100

export interface ReminderRunResult {
  sent: number
  /** Due but held back by the per-address daily cap; retried on a later run. */
  deferred: number
}

export async function sendDueReminders(deps: Deps): Promise<ReminderRunResult> {
  const now = deps.clock()
  const s = envelopeReminderSettings
  const sentSoFar = sql`(select count(*) from ${reminderSends} where ${reminderSends.recipientId} = ${recipients.id})`
  const currentStep = sql`(select min(r2.routing_order) from ${recipients} r2 where r2.envelope_id = ${recipients.envelopeId} and r2.role = 'signer' and r2.status <> 'signed')`
  const anchor = sql`coalesce(${recipients.lastRemindedAt}, ${recipients.invitedAt})`
  const interval = sql`(case when ${sentSoFar} = 0 then ${s.firstAfterDays} else coalesce(${s.repeatEveryDays}, ${s.firstAfterDays}) end)`
  const cap = sql`(case when ${s.repeatEveryDays} is null then 1 else ${s.maxReminders} end)`

  const candidates = await deps.db
    .select({ envelopeId: recipients.envelopeId, recipientId: recipients.id })
    .from(recipients)
    .innerJoin(envelopes, eq(envelopes.id, recipients.envelopeId))
    .innerJoin(s, eq(s.envelopeId, envelopes.id))
    .where(
      and(
        eq(s.enabled, true),
        eq(envelopes.status, 'sent'),
        gt(envelopes.expiresAt, now),
        eq(recipients.role, 'signer'),
        inArray(recipients.status, ['sent', 'viewed']),
        sql`${recipients.routingOrder} = ${currentStep}`,
        sql`${recipients.email} <> (select lower(${users.email}) from ${users} where ${users.id} = ${envelopes.createdBy})`, // never the sender
        sql`${sentSoFar} < ${cap}`,
        sql`${anchor} + ${interval} * ${DAY_MS} <= ${now.getTime()}`,
      ),
    )
    .orderBy(asc(anchor), asc(recipients.id))
    .limit(BATCH)

  const result: ReminderRunResult = { sent: 0, deferred: 0 }
  for (const c of candidates) {
    try {
      const outcome = await remindIfDue(deps, c.envelopeId, c.recipientId, now)
      if (outcome === 'deferred') result.deferred++
      else if (outcome) {
        result.sent++
        await runAfterCommit([outcome])
      }
    } catch (err) {
      deps.log.error('automatic reminder failed', { envelopeId: c.envelopeId, recipientId: c.recipientId, err })
    }
  }
  if (result.sent || result.deferred) deps.log.info('automatic reminders', { ...result })
  return result
}

/** Re-check one signer inside a transaction and record the reminder; returns the mail task to run after commit. */
async function remindIfDue(deps: Deps, envelopeId: string, recipientId: string, now: Date): Promise<AfterCommit | 'deferred' | null> {
  return runInTx(deps.db, async (tx) => {
    const env = await getEnvelopeRow(tx, envelopeId)
    const all = await loadRecipients(tx, envelopeId)
    const r = all.find((x) => x.id === recipientId)
    if (!r || r.delivery === 'embedded') return null // ee embedded signers are never emailed
    const [sender] = await tx.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, env.createdBy)).limit(1)
    const settings = await loadSettings(tx, envelopeId)
    const automaticSent = (await automaticCounts(tx, [r.id])).get(r.id) ?? 0
    const due = nextReminderAt({ settings, envelope: env, senderEmail: sender?.email ?? null, recipient: r, all, automaticSent })
    if (!due || due.getTime() > now.getTime() || !sender) return null
    if ((await sentToEmailSince(tx, r.email, new Date(now.getTime() - DAY_MS))) >= MAX_AUTOMATIC_PER_EMAIL_PER_DAY) return 'deferred'

    // Compare-and-set: only the run that still sees the old last_reminded_at sends this reminder.
    const [row] = await tx
      .update(recipients)
      .set({ lastRemindedAt: now, updatedAt: now })
      .where(and(eq(recipients.id, r.id), r.lastRemindedAt ? eq(recipients.lastRemindedAt, r.lastRemindedAt) : isNull(recipients.lastRemindedAt)))
      .returning()
    if (!row) return null
    await tx.insert(reminderSends).values({ id: newId('rms'), envelopeId, recipientId: r.id, email: r.email, sentAt: now })
    const token = await issueSigningToken(deps, tx, { envelopeId, recipientId: r.id, expiresAt: env.expiresAt! })
    await recordEvent(deps, tx, {
      envelopeId,
      type: 'recipient.reminded',
      actor: SYSTEM_ACTOR,
      meta: NO_REQUEST,
      data: { recipientId: r.id, recipientName: r.name, email: r.email, automatic: true, reminderNumber: automaticSent + 1 },
    })
    return signMailTask(deps, { variant: 'reminder', envelope: env, sender, recipient: row, token })
  })
}

export const automaticRemindersJob: Job = {
  name: 'automatic-reminders',
  everyMs: REMINDER_JOB_EVERY_MS,
  run: async (deps) => void (await sendDueReminders(deps)),
}
