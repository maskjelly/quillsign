import type { Branding } from '@quillsign/core'
import { AppError, entitlementsFor, sha256HexSync, storageKeys, workspaces, type Deps } from '@quillsign/server/plugin-api'
import { randomBytes } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { branding } from './schema'

// Custom branding (task #11, decision design:branding): logo + accent colour on signer pages and emails.

export const MAX_LOGO_BYTES = 1024 * 1024

type Row = typeof branding.$inferSelect
type BrandingDeps = Pick<Deps, 'db' | 'clock' | 'storage' | 'config'>

export async function getBrandingRow(deps: Pick<Deps, 'db'>, workspaceId: string): Promise<Row | null> {
  const [row] = await deps.db.select().from(branding).where(eq(branding.workspaceId, workspaceId)).limit(1)
  return row ?? null
}

/** Absolute logo URL (emails need absolute URLs); ?v= busts caches when the logo changes. */
export function logoUrl(config: Deps['config'], workspaceId: string, sha256: string): string {
  return `${config.appUrl}/api/branding/${encodeURIComponent(workspaceId)}/logo?v=${sha256.slice(0, 12)}`
}

export function toBranding(config: Deps['config'], row: Row | null): Branding {
  return {
    logoUrl: row?.logoStorageKey && row.logoSha256 ? logoUrl(config, row.workspaceId, row.logoSha256) : null,
    accentColor: row?.accentColor ?? null,
  }
}

/**
 * hooks.branding implementation. Custom logo/accent only while the workspace holds the `branding` entitlement and
 * something is set; `whiteLabel` + workspace `name` while it holds `white_label` (task #166: signer pages and
 * emails drop "Secured by Quillsign" and the Quillsign mark). Neither applies -> null (Quillsign defaults).
 */
export function createBrandingHook(deps: Pick<Deps, 'db' | 'clock' | 'hooks' | 'config'>) {
  return async (workspaceId: string): Promise<Branding | null> => {
    const row = await getBrandingRow(deps, workspaceId)
    const ent = await entitlementsFor(deps, workspaceId)
    const custom = row && (row.accentColor || row.logoStorageKey) && ent.has('branding') ? toBranding(deps.config, row) : null
    if (!ent.has('white_label')) return custom
    const [ws] = await deps.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1)
    return { ...(custom ?? { logoUrl: null, accentColor: null }), whiteLabel: true, name: ws?.name ?? null }
  }
}

async function upsert(deps: BrandingDeps, workspaceId: string, set: Partial<Omit<Row, 'workspaceId'>>): Promise<Row> {
  const now = deps.clock()
  await deps.db
    .insert(branding)
    .values({ workspaceId, updatedAt: now, ...set })
    .onConflictDoUpdate({ target: branding.workspaceId, set: { ...set, updatedAt: now } })
  return (await getBrandingRow(deps, workspaceId))!
}

export function setAccentColor(deps: BrandingDeps, workspaceId: string, accentColor: string | null): Promise<Row> {
  return upsert(deps, workspaceId, { accentColor })
}

/** Detect PNG / JPEG by magic bytes; anything else (SVG, GIF, WebP, HTML…) is refused. */
export function sniffImageType(bytes: Uint8Array): { contentType: 'image/png'; ext: 'png' } | { contentType: 'image/jpeg'; ext: 'jpg' } | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return { contentType: 'image/png', ext: 'png' }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { contentType: 'image/jpeg', ext: 'jpg' }
  return null
}

type LogoColumns = Pick<Row, 'logoStorageKey' | 'logoContentType' | 'logoSha256' | 'logoSizeBytes'>
/** Bounded so a pathological stream of concurrent writers cannot spin a request forever. */
const MAX_SWAP_ATTEMPTS = 20
const NO_LOGO: LogoColumns = { logoStorageKey: null, logoContentType: null, logoSha256: null, logoSizeBytes: null }

/**
 * Atomic reference swap: point the row at `next` only if it still references `expected` (null = no logo).
 * Returns the updated row, or null when another update got there first.
 */
async function swapLogo(deps: BrandingDeps, workspaceId: string, expected: string | null, next: LogoColumns): Promise<Row | null> {
  const [row] = await deps.db
    .update(branding)
    .set({ ...next, updatedAt: deps.clock() })
    .where(and(eq(branding.workspaceId, workspaceId), expected === null ? isNull(branding.logoStorageKey) : eq(branding.logoStorageKey, expected)))
    .returning()
  return row ?? null
}

/** Best-effort removal of a superseded revision: nothing references it any more, so failure only leaks a blob. */
async function deleteRevision(deps: BrandingDeps, key: string): Promise<void> {
  await deps.storage.delete(key).catch(() => {})
}

/**
 * Store a new logo revision and make it current. Concurrency (task #76):
 * - every upload writes its own immutable key (sha prefix + random nonce), so bytes behind a key never change
 *   and the public ETag (the row's sha256) always describes the bytes served for that row's key;
 * - the row is switched with a compare-and-swap on logo_storage_key, retried against whatever revision is
 *   current, and only the revision this swap replaced is deleted, after the swap committed. A revision key is
 *   referenced by at most one swap, so no other writer can still be about to publish it.
 */
export async function setLogo(
  deps: BrandingDeps,
  workspaceId: string,
  bytes: Uint8Array,
  type: { contentType: 'image/png' | 'image/jpeg'; ext: 'png' | 'jpg' },
): Promise<Row> {
  const sha256 = sha256HexSync(bytes)
  const key = storageKeys.brandingLogo(workspaceId, `${sha256.slice(0, 16)}_${randomBytes(8).toString('hex')}`, type.ext)
  await deps.storage.put(key, bytes, type.contentType)
  const next: LogoColumns = { logoStorageKey: key, logoContentType: type.contentType, logoSha256: sha256, logoSizeBytes: bytes.byteLength }
  try {
    for (let attempt = 0; attempt < MAX_SWAP_ATTEMPTS; attempt++) {
      const current = await getBrandingRow(deps, workspaceId)
      // Make sure the row exists (no-op when another writer created it first), then compare against it.
      if (!current) await deps.db.insert(branding).values({ workspaceId, updatedAt: deps.clock() }).onConflictDoNothing()
      const previous = current?.logoStorageKey ?? null
      const row = await swapLogo(deps, workspaceId, previous, next)
      if (!row) continue // another update won this round; compare against the revision it installed
      if (previous) await deleteRevision(deps, previous)
      return row
    }
    throw new AppError('conflict', 'The logo is being changed by someone else. Try again.')
  } catch (err) {
    // Clean up our revision unless the row ended up referencing it (e.g. a swap that committed, then errored).
    const current = await getBrandingRow(deps, workspaceId).catch(() => undefined)
    if (current !== undefined && current?.logoStorageKey !== key) await deleteRevision(deps, key)
    throw err
  }
}

/**
 * Remove the logo the caller saw. If another upload replaced it meanwhile, that newer logo is kept (the delete
 * is ordered before it) and the current row is returned. The blob is deleted only after the row stopped
 * referencing it.
 */
export async function deleteLogo(deps: BrandingDeps, workspaceId: string): Promise<Row> {
  const current = await getBrandingRow(deps, workspaceId)
  if (!current?.logoStorageKey) return current ?? upsert(deps, workspaceId, {})
  const row = await swapLogo(deps, workspaceId, current.logoStorageKey, NO_LOGO)
  if (!row) return (await getBrandingRow(deps, workspaceId))!
  await deleteRevision(deps, current.logoStorageKey)
  return row
}

/** Logo bytes for the public endpoint, or null when unset or the workspace is not entitled. */
export async function readPublicLogo(
  deps: Pick<Deps, 'db' | 'clock' | 'hooks' | 'storage'>,
  workspaceId: string,
): Promise<{ bytes: Uint8Array; contentType: string; sha256: string } | null> {
  let row = await getBrandingRow(deps, workspaceId)
  if (!row?.logoStorageKey) return null
  if (!(await entitlementsFor(deps, workspaceId)).has('branding')) return null
  // A revision may be deleted right after a newer one replaced it: re-read the row and follow the swap.
  for (let attempt = 0; attempt < 3 && row?.logoStorageKey && row.logoContentType && row.logoSha256; attempt++) {
    try {
      return { bytes: await deps.storage.get(row.logoStorageKey), contentType: row.logoContentType, sha256: row.logoSha256 }
    } catch {
      const key: string = row.logoStorageKey
      row = await getBrandingRow(deps, workspaceId)
      if (row?.logoStorageKey === key) return null // genuinely missing
    }
  }
  return null
}
