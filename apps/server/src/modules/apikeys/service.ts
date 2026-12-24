import { newId, randomToken, type ApiKey, type WorkspaceRole } from '@quillsign/core'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { sha256HexSync } from '../../platform/crypto'
import { AppError, notFound } from '../../platform/errors'
import { users } from '../auth/schema'
import { memberships } from '../workspaces/schema'
import { apiKeys, apiRequestCounts } from './schema'

// API keys (docs/ARCHITECTURE.md §8, §10.8; task #41). Secret = 'qs_' + base64url(32 bytes), shown once,
// stored as sha256 hex. A key acts as its creator inside the key's workspace.

export const API_KEY_PREFIX = 'qs_'
/** qs_ + 43 base64url chars (32 bytes). */
export const API_KEY_RE = /^qs_[A-Za-z0-9_-]{43}$/
export const MAX_ACTIVE_KEYS_PER_WORKSPACE = 50
/** last_used_at is written at most this often per key. */
const LAST_USED_RESOLUTION_MS = 60_000

type DbDeps = Pick<Deps, 'db' | 'clock'>

type ApiKeyRow = typeof apiKeys.$inferSelect

function toApiKey(row: ApiKeyRow, creator: { id: string; name: string; email: string }): ApiKey {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdBy: creator,
  }
}

/** Active (not revoked) keys of a workspace, newest first. */
export async function listApiKeys(deps: DbDeps, workspaceId: string): Promise<ApiKey[]> {
  const rows = await deps.db
    .select({ key: apiKeys, user: { id: users.id, name: users.name, email: users.email } })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.createdBy))
    .where(and(eq(apiKeys.workspaceId, workspaceId), isNull(apiKeys.revokedAt)))
    .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id))
  return rows.map((r) => toApiKey(r.key, r.user))
}

export async function createApiKey(
  deps: DbDeps,
  input: { workspaceId: string; user: { id: string; name: string; email: string }; name: string },
): Promise<{ apiKey: ApiKey; secret: string }> {
  const active = await deps.db
    .select({ n: sql<number>`count(*)` })
    .from(apiKeys)
    .where(and(eq(apiKeys.workspaceId, input.workspaceId), isNull(apiKeys.revokedAt)))
  if ((active[0]?.n ?? 0) >= MAX_ACTIVE_KEYS_PER_WORKSPACE) {
    throw new AppError('conflict', `A workspace can have at most ${MAX_ACTIVE_KEYS_PER_WORKSPACE} active API keys. Revoke one first.`)
  }
  const secret = API_KEY_PREFIX + randomToken(32)
  const row: ApiKeyRow = {
    id: newId('key'),
    workspaceId: input.workspaceId,
    createdBy: input.user.id,
    name: input.name,
    prefix: secret.slice(API_KEY_PREFIX.length, API_KEY_PREFIX.length + 8),
    keyHash: sha256HexSync(secret),
    lastUsedAt: null,
    revokedAt: null,
    createdAt: deps.clock(),
  }
  await deps.db.insert(apiKeys).values(row)
  return { apiKey: toApiKey(row, input.user), secret }
}

/** Revoke a key of this workspace. Foreign or already revoked ids are 404. */
export async function revokeApiKey(deps: DbDeps, workspaceId: string, keyId: string): Promise<void> {
  const res = await deps.db
    .update(apiKeys)
    .set({ revokedAt: deps.clock() })
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.workspaceId, workspaceId), isNull(apiKeys.revokedAt)))
    .returning({ id: apiKeys.id })
  if (res.length === 0) throw notFound('API key not found.')
}

export interface ApiKeyPrincipal {
  keyId: string
  workspaceId: string
  userId: string
  email: string
  name: string
  isInstanceAdmin: boolean
  role: WorkspaceRole
}

/**
 * Resolve a Bearer secret to its key, creator and the creator's current role in the key's workspace.
 * Returns null for malformed, unknown or revoked keys, and when the creator is no longer a member.
 */
export async function authenticateApiKey(deps: DbDeps, secret: string): Promise<ApiKeyPrincipal | null> {
  if (!API_KEY_RE.test(secret)) return null
  const [row] = await deps.db
    .select({ key: apiKeys, user: users, role: memberships.role })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.createdBy))
    .innerJoin(memberships, and(eq(memberships.userId, apiKeys.createdBy), eq(memberships.workspaceId, apiKeys.workspaceId)))
    .where(and(eq(apiKeys.keyHash, sha256HexSync(secret)), isNull(apiKeys.revokedAt)))
    .limit(1)
  if (!row) return null
  const now = deps.clock()
  if (!row.key.lastUsedAt || now.getTime() - row.key.lastUsedAt.getTime() >= LAST_USED_RESOLUTION_MS) {
    await deps.db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, row.key.id))
  }
  return {
    keyId: row.key.id,
    workspaceId: row.key.workspaceId,
    userId: row.user.id,
    email: row.user.email,
    name: row.user.name,
    isInstanceAdmin: row.user.isInstanceAdmin,
    role: row.role,
  }
}

/** UTC calendar day 'YYYY-MM-DD'. */
export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/** Count one API request for the workspace today and return the new total. */
export async function countApiRequest(deps: DbDeps, workspaceId: string): Promise<number> {
  const day = utcDay(deps.clock())
  const [row] = await deps.db
    .insert(apiRequestCounts)
    .values({ workspaceId, day, count: 1 })
    .onConflictDoUpdate({
      target: [apiRequestCounts.workspaceId, apiRequestCounts.day],
      set: { count: sql`${apiRequestCounts.count} + 1` },
    })
    .returning({ count: apiRequestCounts.count })
  return row?.count ?? 1
}

/** Seconds until the next UTC midnight (Retry-After for the daily limit). */
export function secondsUntilUtcMidnight(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000))
}
