import { newId, type EnvelopeStatus, type RecipientRole, type RecipientStatus } from '@quillsign/core'
import { signerTurn } from '@quillsign/core/envelope'
import {
  AppError,
  apiKeys,
  entitlementsFor,
  EMBEDDED_SESSION_MS,
  issueSigningTokenRow,
  notFound,
  recipients,
  recordEvent,
  runInTx,
  setRecipientDelivery,
  signingTokens,
  signLink,
  userActor,
  validationFailed,
  type AuthContext,
  type Deps,
  type RequestMeta,
} from '@quillsign/server/plugin-api'
import { and, eq, isNull } from 'drizzle-orm'
import { normalizeAllowedOrigin, normalizeFrameOrigin, originAllowed, type OriginCheck } from './origins'
import { embeddedSessions, embeddedSettings } from './schema'

// Embedded signing (task #110, docs/EMBEDDING.md): workspace framing origins, short-lived embedded sessions
// created by the sender's app with an API key, and the frame-origin hook the signer page's CSP is built from.

export const OPEN_WINDOW = { defaultSeconds: 300, minSeconds: 30, maxSeconds: 3600 } as const

type EmbeddedDeps = Pick<Deps, 'db' | 'clock' | 'hooks' | 'config'>
type EnvelopeRow = { id: string; workspaceId: string; status: EnvelopeStatus; expiresAt: Date | null }

export async function getAllowedOrigins(deps: Pick<Deps, 'db'>, workspaceId: string): Promise<string[]> {
  const [row] = await deps.db.select().from(embeddedSettings).where(eq(embeddedSettings.workspaceId, workspaceId)).limit(1)
  return row?.allowedOrigins ?? []
}

const production = (deps: Pick<Deps, 'config'>) => ({ production: deps.config.nodeEnv === 'production' })

/** Validate, normalize and de-duplicate; 422 validation_failed with one entry per refused origin. */
export function normalizeOriginList(deps: Pick<Deps, 'config'>, input: string[]): string[] {
  const problems: { path: string; message: string }[] = []
  const out: string[] = []
  input.forEach((raw, i) => {
    const r: OriginCheck = normalizeAllowedOrigin(raw, production(deps))
    if (!r.ok) problems.push({ path: `allowedOrigins.${i}`, message: r.message })
    else if (!out.includes(r.origin)) out.push(r.origin)
  })
  if (problems.length) throw validationFailed(problems)
  return out
}

export async function setAllowedOrigins(deps: EmbeddedDeps, workspaceId: string, userId: string, origins: string[]): Promise<string[]> {
  const now = deps.clock()
  await deps.db
    .insert(embeddedSettings)
    .values({ workspaceId, allowedOrigins: origins, updatedBy: userId, updatedAt: now })
    .onConflictDoUpdate({ target: embeddedSettings.workspaceId, set: { allowedOrigins: origins, updatedBy: userId, updatedAt: now } })
  return origins
}

type RecipientRow = { id: string; envelopeId: string; name: string; email: string; role: RecipientRole; status: RecipientStatus; routingOrder: number; delivery: 'email' | 'embedded' }

async function loadRecipientRows(deps: Pick<Deps, 'db'>, envelopeId: string): Promise<RecipientRow[]> {
  return deps.db
    .select({
      id: recipients.id,
      envelopeId: recipients.envelopeId,
      name: recipients.name,
      email: recipients.email,
      role: recipients.role,
      status: recipients.status,
      routingOrder: recipients.routingOrder,
      delivery: recipients.delivery,
    })
    .from(recipients)
    .where(eq(recipients.envelopeId, envelopeId))
}

async function recipientOf(deps: Pick<Deps, 'db'>, envelopeId: string, recipientId: string) {
  const all = await loadRecipientRows(deps, envelopeId)
  const r = all.find((x) => x.id === recipientId)
  if (!r) throw notFound('Recipient not found.')
  return { r, all }
}

/** Draft envelopes: choose embedded or email delivery before sending (sent envelopes switch via createSession). */
export async function setDelivery(deps: EmbeddedDeps, env: EnvelopeRow, recipientId: string, embedded: boolean): Promise<void> {
  if (env.status !== 'draft') {
    throw new AppError('invalid_state', 'Delivery can be changed only on a draft. For a sent envelope, create an embedded session for the recipient instead.')
  }
  const { r } = await recipientOf(deps, env.id, recipientId)
  if (r.role !== 'signer') throw validationFailed([{ path: 'embedded', message: 'Only signers can sign embedded; copy recipients are emailed.' }])
  await setRecipientDelivery(deps, deps.db, r.id, embedded ? 'embedded' : 'email')
}

export interface CreateSessionInput {
  openWithinSeconds?: number | undefined
  frameOrigin?: string | undefined
}

export interface EmbeddedSession {
  sessionId: string
  url: string
  envelopeId: string
  recipientId: string
  /** Open the URL before this time; the first open starts a session of sessionSeconds. */
  openBy: string
  sessionSeconds: number
  /** Origins allowed to frame this session's page (its CSP frame-ancestors). Empty: open it top-level only. */
  frameOrigins: string[]
}

/** Create an embedded signing session for a signer whose turn it is. API keys only (the route checks). */
export async function createSession(
  deps: EmbeddedDeps,
  auth: AuthContext,
  meta: RequestMeta,
  env: EnvelopeRow,
  recipientId: string,
  input: CreateSessionInput,
): Promise<EmbeddedSession> {
  const now = deps.clock()
  const { r, all } = await recipientOf(deps, env.id, recipientId)
  const turn = signerTurn({ envelopeStatus: env.status, expiresAt: env.expiresAt, now, recipient: r, recipients: all })
  if (!turn.ok) throw new AppError(turn.code, turn.code === 'not_your_turn' ? 'It is not this recipient’s turn to sign yet.' : turn.message)

  const allowed = await getAllowedOrigins(deps, env.workspaceId)
  let frameOrigin: string | null = null
  if (input.frameOrigin !== undefined) {
    const check = normalizeFrameOrigin(input.frameOrigin, production(deps))
    if (!check.ok) throw validationFailed([{ path: 'frameOrigin', message: check.message }])
    if (!originAllowed(check.origin, allowed)) {
      throw validationFailed(
        [{ path: 'frameOrigin', message: `${check.origin} is not an allowed origin of this workspace. Add it in the embedded signing settings first.` }],
        'This origin may not frame Quillsign signing pages.',
      )
    }
    frameOrigin = check.origin
  }

  const openWithin = input.openWithinSeconds ?? OPEN_WINDOW.defaultSeconds
  const openBy = new Date(Math.min(now.getTime() + openWithin * 1000, env.expiresAt?.getTime() ?? Infinity))
  const [key] = auth.apiKeyId ? await deps.db.select({ name: apiKeys.name }).from(apiKeys).where(eq(apiKeys.id, auth.apiKeyId)).limit(1) : []
  const sessionId = newId('ems')

  const token = await runInTx(deps.db, async (tx) => {
    const markedEmbedded = r.delivery !== 'embedded'
    if (markedEmbedded) await setRecipientDelivery(deps, tx, r.id, 'embedded') // emailed links stop working
    const issued = await issueSigningTokenRow(deps, tx, { envelopeId: env.id, recipientId: r.id, expiresAt: openBy, purpose: 'embedded' })
    await tx.insert(embeddedSessions).values({
      id: sessionId,
      tokenId: issued.id,
      workspaceId: env.workspaceId,
      envelopeId: env.id,
      recipientId: r.id,
      apiKeyId: auth.apiKeyId!,
      frameOrigin,
      openBy,
      createdAt: now,
    })
    await recordEvent(deps, tx, {
      envelopeId: env.id,
      type: 'recipient.embedded_session',
      actor: userActor(auth),
      meta,
      data: {
        recipientId: r.id,
        recipientName: r.name,
        email: r.email,
        sessionId,
        apiKeyId: auth.apiKeyId,
        apiKeyName: key?.name ?? null,
        authentication: 'sender_app',
        frameOrigin,
        openBy: openBy.toISOString(),
        markedEmbedded,
      },
    })
    return issued.token
  })

  return {
    sessionId,
    url: signLink(deps.config.appUrl, token),
    envelopeId: env.id,
    recipientId: r.id,
    openBy: openBy.toISOString(),
    sessionSeconds: EMBEDDED_SESSION_MS / 1000,
    frameOrigins: frameOrigin ? [frameOrigin] : allowed,
  }
}

/** Revoke a session's link at once (e.g. the user logged out of the host app). Idempotent. */
export async function revokeSession(deps: EmbeddedDeps, workspaceId: string, sessionId: string): Promise<void> {
  const [s] = await deps.db
    .select({ tokenId: embeddedSessions.tokenId })
    .from(embeddedSessions)
    .where(and(eq(embeddedSessions.id, sessionId), eq(embeddedSessions.workspaceId, workspaceId)))
    .limit(1)
  if (!s) throw notFound('Embedded session not found.')
  await deps.db
    .update(signingTokens)
    .set({ revokedAt: deps.clock() })
    .where(and(eq(signingTokens.id, s.tokenId), isNull(signingTokens.revokedAt)))
}

/**
 * hooks.embeddedFrameOrigins: who may frame this session's signer page. Nothing unless the workspace still holds
 * `embedded_signing`; the session's own frameOrigin when it named one (and it is still allowed), else every
 * allowed origin of the workspace.
 */
export function createFrameOriginsHook(deps: EmbeddedDeps) {
  return async ({ tokenId, workspaceId }: { tokenId: string; workspaceId: string }): Promise<string[]> => {
    const [s] = await deps.db
      .select({ frameOrigin: embeddedSessions.frameOrigin, workspaceId: embeddedSessions.workspaceId })
      .from(embeddedSessions)
      .where(eq(embeddedSessions.tokenId, tokenId))
      .limit(1)
    if (!s || s.workspaceId !== workspaceId) return []
    if (!(await entitlementsFor(deps, workspaceId)).has('embedded_signing')) return []
    const allowed = await getAllowedOrigins(deps, workspaceId)
    if (s.frameOrigin) return originAllowed(s.frameOrigin, allowed) ? [s.frameOrigin] : []
    return allowed
  }
}
