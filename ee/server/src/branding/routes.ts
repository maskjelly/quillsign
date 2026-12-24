import type { Branding } from '@quillsign/core'
import {
  AppError,
  createRouter,
  notFound,
  parseJson,
  recordOrgEventFor,
  requireAuth,
  requireFeature,
  validationFailed,
  type AuthContext,
  type Deps,
} from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { contrastWithWhite, HEX_COLOR_RE, MIN_CONTRAST_ON_WHITE, suggestAccessibleAccent } from './color'
import { MAX_LOGO_BYTES, deleteLogo, getBrandingRow, readPublicLogo, setAccentColor, setLogo, sniffImageType, toBranding } from './service'

// Branding API (docs/ARCHITECTURE.md §10.9, task #11).
//   /api/ee/branding           GET (any member, readable without entitlement for previews), PUT (owner/admin + branding)
//   /api/ee/branding/logo      POST multipart `file` PNG/JPEG <= 1 MB, DELETE (owner/admin + branding)
//   /api/branding/:ws/logo     public logo bytes, only while the workspace is entitled

const updateSchema = z.object({ accentColor: z.string().trim().toLowerCase().nullable() }).strict()

function assertCanEdit(auth: AuthContext) {
  if (auth.role !== 'owner' && auth.role !== 'admin') throw new AppError('forbidden', 'Only workspace owners and admins can change branding.')
}

export function brandingRoutes(deps: Deps) {
  const r = createRouter()

  r.get('/', async (c) => {
    const auth = requireAuth(c)
    c.header('Cache-Control', 'private, no-store')
    return c.json<Branding>(toBranding(deps.config, await getBrandingRow(deps, auth.workspaceId)))
  })

  r.put('/', requireFeature('branding'), async (c) => {
    const auth = requireAuth(c)
    assertCanEdit(auth)
    const { accentColor } = await parseJson(c, updateSchema)
    if (accentColor !== null) {
      if (!HEX_COLOR_RE.test(accentColor)) {
        throw validationFailed([{ path: 'accentColor', message: 'Use a hex colour like #2456e6.' }])
      }
      if (contrastWithWhite(accentColor) < MIN_CONTRAST_ON_WHITE) {
        const suggestion = suggestAccessibleAccent(accentColor)
        throw validationFailed(
          [{ path: 'accentColor', message: `White text on ${accentColor} is hard to read (contrast below ${MIN_CONTRAST_ON_WHITE}:1). Try ${suggestion}.` }],
          `Choose a darker accent colour, for example ${suggestion}.`,
        )
      }
    }
    const row = await setAccentColor(deps, auth.workspaceId, accentColor)
    await recordOrgEventFor(c, { type: 'branding.updated', data: { accentColor } })
    return c.json<Branding>(toBranding(deps.config, row))
  })

  r.post('/logo', requireFeature('branding'), async (c) => {
    const auth = requireAuth(c)
    assertCanEdit(auth)
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
      throw new AppError('unsupported_media_type', 'Upload the logo as multipart/form-data with a "file" field.')
    }
    const form = await c.req.parseBody()
    const file = form.file
    if (!(file instanceof File)) throw validationFailed([{ path: 'file', message: 'Choose a PNG or JPEG image.' }])
    if (file.size > MAX_LOGO_BYTES) throw new AppError('payload_too_large', 'Logos can be at most 1 MB.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.byteLength === 0) throw validationFailed([{ path: 'file', message: 'The file is empty.' }])
    const type = sniffImageType(bytes)
    if (!type) throw new AppError('unsupported_media_type', 'Logos must be PNG or JPEG images (SVG is not accepted).')
    const row = await setLogo(deps, auth.workspaceId, bytes, type)
    await recordOrgEventFor(c, { type: 'branding.updated', data: { logo: 'uploaded', contentType: type, sizeBytes: bytes.byteLength } })
    return c.json<Branding>(toBranding(deps.config, row))
  })

  r.delete('/logo', requireFeature('branding'), async (c) => {
    const auth = requireAuth(c)
    assertCanEdit(auth)
    const row = await deleteLogo(deps, auth.workspaceId)
    await recordOrgEventFor(c, { type: 'branding.updated', data: { logo: 'removed' } })
    return c.json<Branding>(toBranding(deps.config, row))
  })

  return r
}

/** Public logo bytes, linked from signer pages and emails. */
export function publicLogoRoutes(deps: Deps) {
  const r = createRouter()
  r.get('/:workspaceId/logo', async (c) => {
    const logo = await readPublicLogo(deps, c.req.param('workspaceId'))
    if (!logo) throw notFound('No logo.')
    return c.body(logo.bytes as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': logo.contentType,
      'Cache-Control': 'public, max-age=300',
      ETag: `"${logo.sha256.slice(0, 32)}"`,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    })
  })
  return r
}
