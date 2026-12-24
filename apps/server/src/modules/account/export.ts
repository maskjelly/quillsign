import type { AccountExport } from '@quillsign/core'
import { and, eq, inArray, ne } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { apiKeys } from '../apikeys/schema'
import { auditEvents } from '../audit/schema'
import { sessions, users } from '../auth/schema'
import { documents, envelopes, recipients } from '../envelopes/schema'
import { templates } from '../templates/schema'
import { memberships, workspaces } from '../workspaces/schema'

// GET /api/account/export (task #113): the account's personal data as one JSON document. Metadata only: no
// document bytes, and for envelopes someone else sent, only the user's own part (what their link already shows).
//
// Access rules (tasks #206, #210):
// - Mailbox-derived data (envelopes sent TO the account's address, and the audit events performed as that
//   recipient) is only exported once the account's CURRENT email is verified. Signing up with someone else's
//   address must not reveal their envelopes, sender details, signing IPs or history.
// - Envelopes the user created are exported in full (recipients, every audit event) only while the user is
//   still a member of the envelope's workspace, which is when they can read those envelopes in the app. For
//   envelopes in workspaces the user has left or was removed from, only the user's own data is exported: the
//   content they authored (title, subject, message, documents they uploaded, creation/send time) and the audit
//   events they performed themselves. Recipients, outcomes (completion, decline, void, expiry, final hash) and
//   other actors' events are third-party activity and are withheld; status is reported as 'sent' or 'draft'.

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)
const isoReq = (d: Date) => d.toISOString()

export async function buildAccountExport(deps: Pick<Deps, 'db' | 'clock'>, userId: string, currentSessionId: string | null): Promise<AccountExport> {
  const db = deps.db
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!user) throw new Error('user not found')

  const ws = await db
    .select({ id: workspaces.id, name: workspaces.name, kind: workspaces.kind, role: memberships.role, joinedAt: memberships.createdAt })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, userId))
  const sess = await db.select().from(sessions).where(eq(sessions.userId, userId))
  const keys = await db.select().from(apiKeys).where(eq(apiKeys.createdBy, userId))
  const tpls = await db.select().from(templates).where(eq(templates.createdBy, userId))

  const sent = await db.select().from(envelopes).where(eq(envelopes.createdBy, userId))
  const memberOf = new Set(ws.map((w) => w.id))
  const isCurrent = (e: { workspaceId: string }) => memberOf.has(e.workspaceId)
  const sentIds = sent.map((e) => e.id)
  const currentIds = sent.filter(isCurrent).map((e) => e.id)
  const formerIds = sent.filter((e) => !isCurrent(e)).map((e) => e.id)
  const sentDocs = sentIds.length ? await db.select().from(documents).where(inArray(documents.envelopeId, sentIds)) : []
  const sentRcps = currentIds.length ? await db.select().from(recipients).where(inArray(recipients.envelopeId, currentIds)) : []

  const mailboxVerified = user.emailVerifiedAt !== null
  const received = !mailboxVerified
    ? []
    : await db
        .select({ r: recipients, e: envelopes, senderName: users.name, senderEmail: users.email })
        .from(recipients)
        .innerJoin(envelopes, eq(envelopes.id, recipients.envelopeId))
        .innerJoin(users, eq(users.id, envelopes.createdBy))
        .where(and(eq(recipients.email, user.email), ne(envelopes.createdBy, userId), ne(envelopes.status, 'draft')))

  const currentEvents = currentIds.length ? await db.select().from(auditEvents).where(inArray(auditEvents.envelopeId, currentIds)) : []
  const formerEvents = formerIds.length
    ? await db
        .select()
        .from(auditEvents)
        .where(and(inArray(auditEvents.envelopeId, formerIds), eq(auditEvents.actorType, 'user'), eq(auditEvents.actorId, userId)))
    : []
  const sentEvents = [...currentEvents, ...formerEvents]
  const myRecipientIds = received.map((x) => x.r.id)
  const receivedEvents = myRecipientIds.length
    ? await db
        .select()
        .from(auditEvents)
        .where(and(inArray(auditEvents.envelopeId, received.map((x) => x.e.id)), inArray(auditEvents.actorId, myRecipientIds)))
    : []

  return {
    format: 'quillsign.account-export',
    version: 1,
    exportedAt: isoReq(deps.clock()),
    profile: {
      id: user.id, email: user.email, name: user.name, emailVerifiedAt: iso(user.emailVerifiedAt), isInstanceAdmin: user.isInstanceAdmin,
      createdAt: isoReq(user.createdAt), updatedAt: isoReq(user.updatedAt),
    },
    workspaces: ws.map((w) => ({ id: w.id, name: w.name, kind: w.kind, role: w.role, joinedAt: isoReq(w.joinedAt) })),
    sessions: sess.map((s) => ({
      createdAt: isoReq(s.createdAt), lastSeenAt: isoReq(s.lastSeenAt), expiresAt: isoReq(s.expiresAt), ip: s.ip, userAgent: s.userAgent,
      current: s.id === currentSessionId,
    })),
    apiKeys: keys.map((k) => ({
      id: k.id, workspaceId: k.workspaceId, name: k.name, prefix: k.prefix, createdAt: isoReq(k.createdAt), lastUsedAt: iso(k.lastUsedAt), revokedAt: iso(k.revokedAt),
    })),
    templates: tpls.map((t) => ({ id: t.id, workspaceId: t.workspaceId, title: t.title, createdAt: isoReq(t.createdAt) })),
    envelopesSent: sent.map((e) => {
      const full = isCurrent(e)
      return {
        id: e.id, workspaceId: e.workspaceId, title: e.title, subject: e.subject, message: e.message,
        status: full ? e.status : e.status === 'draft' ? ('draft' as const) : ('sent' as const),
        createdAt: isoReq(e.createdAt), sentAt: iso(e.sentAt),
        completedAt: full ? iso(e.completedAt) : null, declinedAt: full ? iso(e.declinedAt) : null,
        voidedAt: full ? iso(e.voidedAt) : null, expiredAt: full ? iso(e.expiredAt) : null,
        voidReason: full ? e.voidReason : null, completedSha256: full ? e.completedSha256 : null,
        documents: sentDocs
          .filter((d) => d.envelopeId === e.id)
          .sort((a, b) => a.position - b.position)
          .map((d) => ({ filename: d.filename, sha256: d.sha256, pageCount: d.pageCount })),
        recipients: sentRcps
          .filter((r) => r.envelopeId === e.id)
          .sort((a, b) => a.position - b.position)
          .map((r) => ({ name: r.name, email: r.email, role: r.role, status: r.status, signedAt: iso(r.signedAt), declinedAt: iso(r.declinedAt) })),
      }
    }),
    envelopesReceived: received.map(({ r, e, senderName, senderEmail }) => ({
      id: e.id, title: e.title, status: e.status, sender: { name: senderName, email: senderEmail },
      sentAt: iso(e.sentAt), completedAt: iso(e.completedAt), completedSha256: e.completedSha256,
      you: {
        recipientId: r.id, name: r.name, email: r.email, role: r.role, status: r.status, invitedAt: iso(r.invitedAt), viewedAt: iso(r.viewedAt),
        signedAt: iso(r.signedAt), declinedAt: iso(r.declinedAt), declineReason: r.declineReason, signIp: r.signIp, signUserAgent: r.signUserAgent,
      },
    })),
    auditEvents: [...sentEvents, ...receivedEvents]
      .sort((a, b) => (a.envelopeId === b.envelopeId ? a.seq - b.seq : a.envelopeId < b.envelopeId ? -1 : 1))
      .map((ev) => ({
        envelopeId: ev.envelopeId, seq: ev.seq, type: ev.type, actor: { type: ev.actorType, id: ev.actorId, label: ev.actorLabel },
        ip: ev.ip, userAgent: ev.userAgent, data: ev.data, createdAt: isoReq(ev.createdAt), hash: ev.hash,
      })),
  }
}
