import type { Branding } from '@quillsign/core'
import { entitlementsFor, sha256HexSync, storageKeys, type Deps } from '@quillsign/server/plugin-api'
import { eq } from 'drizzle-orm'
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
 * hooks.branding implementation: the workspace's branding only while it holds the `branding`
 * entitlement and something is set; otherwise null (signer pages and emails use Quillsign defaults).
 */
export function createBrandingHook(deps: Pick<Deps, 'db' | 'clock' | 'hooks' | 'config'>) {
  return async (workspaceId: string): Promise<Branding | null> => {
    const row = await getBrandingRow(deps, workspaceId)
    if (!row || (!row.accentColor && !row.logoStorageKey)) return null
    if (!(await entitlementsFor(deps, workspaceId)).has('branding')) return null
    return toBranding(deps.config, row)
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

export async function setLogo(
  deps: BrandingDeps,
  workspaceId: string,
  bytes: Uint8Array,
  type: { contentType: 'image/png' | 'image/jpeg'; ext: 'png' | 'jpg' },
): Promise<Row> {
  const key = storageKeys.brandingLogo(workspaceId, type.ext)
  const previous = await getBrandingRow(deps, workspaceId)
  await deps.storage.put(key, bytes, type.contentType)
  const row = await upsert(deps, workspaceId, {
    logoStorageKey: key,
    logoContentType: type.contentType,
    logoSha256: sha256HexSync(bytes),
    logoSizeBytes: bytes.byteLength,
  })
  if (previous?.logoStorageKey && previous.logoStorageKey !== key) await deps.storage.delete(previous.logoStorageKey).catch(() => {})
  return row
}

export async function deleteLogo(deps: BrandingDeps, workspaceId: string): Promise<Row> {
  const previous = await getBrandingRow(deps, workspaceId)
  const row = await upsert(deps, workspaceId, { logoStorageKey: null, logoContentType: null, logoSha256: null, logoSizeBytes: null })
  if (previous?.logoStorageKey) await deps.storage.delete(previous.logoStorageKey).catch(() => {})
  return row
}

/** Logo bytes for the public endpoint, or null when unset or the workspace is not entitled. */
export async function readPublicLogo(
  deps: Pick<Deps, 'db' | 'clock' | 'hooks' | 'storage'>,
  workspaceId: string,
): Promise<{ bytes: Uint8Array; contentType: string; sha256: string } | null> {
  const row = await getBrandingRow(deps, workspaceId)
  if (!row?.logoStorageKey || !row.logoContentType || !row.logoSha256) return null
  if (!(await entitlementsFor(deps, workspaceId)).has('branding')) return null
  try {
    return { bytes: await deps.storage.get(row.logoStorageKey), contentType: row.logoContentType, sha256: row.logoSha256 }
  } catch {
    return null
  }
}
