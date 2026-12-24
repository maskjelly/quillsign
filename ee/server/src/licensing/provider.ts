import { COMMERCIAL_FEATURES } from '@quillsign/core/plans'
import { users, type Deps, type EntitlementProvider, type ResolvedPlan } from '@quillsign/server/plugin-api'
import { count } from 'drizzle-orm'
import { checkLicense, licenseFeatureOverrides, type LicenseCheck } from './license'
import { trustedLicenseKeys } from './keys'

/** Days before expiry at which admins start seeing a renewal warning. */
const RENEWAL_WARNING_DAYS = 30
const DAY_MS = 86_400_000

const formatDate = (iso: string) => new Date(iso).toISOString().slice(0, 10)
/** How long the instance user count used for the seat check is cached. */
const SEAT_COUNT_TTL_MS = 60_000

/**
 * Commercial entitlement provider (docs/ARCHITECTURE.md §9.2, task #10). Wraps the community provider:
 * - cloud: delegates (subscription plan or free; plans are assigned by PUT /api/ee/admin/workspaces/:id/plan).
 * - selfhost, no QUILLSIGN_LICENSE_KEY: Community.
 * - selfhost + valid key: the license plan (enterprise) for every workspace on the instance.
 * - selfhost + invalid / expired key: Community with a warning shown in GET /api/entitlements.
 * The signature is checked once; the validity window is re-checked against deps.clock on every call, so a
 * license that expires while the server runs falls back to Community without a restart.
 */
export function createEeEntitlementProvider(
  deps: Pick<Deps, 'config' | 'clock' | 'log' | 'db'>,
  community: EntitlementProvider,
): EntitlementProvider {
  const licenseKey = deps.config.licenseKey
  const initial: LicenseCheck | null = licenseKey
    ? checkLicense(
        licenseKey,
        trustedLicenseKeys({ isProduction: deps.config.isProduction, overridePublicKey: deps.config.licensePublicKey }),
        deps.clock(),
      )
    : null

  if (deps.config.mode === 'selfhost' && initial) {
    if (initial.status === 'invalid') deps.log.warn('license key rejected; running as Community', { reason: initial.reason })
    else deps.log.info('license key loaded', { licensee: initial.payload.licensee, status: initial.status, expiresAt: initial.payload.expiresAt })
  }

  // Seats are not enforced (nobody is locked out); exceeding them shows a warning to admins.
  let seatCache: { at: number; users: number } | null = null
  async function instanceUsers(now: number): Promise<number> {
    if (!seatCache || now - seatCache.at > SEAT_COUNT_TTL_MS) {
      const [row] = await deps.db.select({ n: count() }).from(users)
      seatCache = { at: now, users: row?.n ?? 0 }
    }
    return seatCache.users
  }

  return {
    async resolve(workspaceId): Promise<ResolvedPlan> {
      if (deps.config.mode === 'cloud' || !initial) return community.resolve(workspaceId)
      if (initial.status === 'invalid') {
        return { plan: 'community', source: 'community', warning: `The license key is not valid (${initial.reason}); running as Community.` }
      }
      const payload = initial.payload
      const now = deps.clock().getTime()
      if (now >= Date.parse(payload.expiresAt)) {
        return { plan: 'community', source: 'community', warning: `License expired on ${formatDate(payload.expiresAt)}; running as Community.` }
      }
      if (now < Date.parse(payload.issuedAt)) {
        return { plan: 'community', source: 'community', warning: `The license is not valid until ${formatDate(payload.issuedAt)}; running as Community.` }
      }
      const daysLeft = Math.ceil((Date.parse(payload.expiresAt) - now) / DAY_MS)
      const userCount = await instanceUsers(now)
      const warning =
        daysLeft <= RENEWAL_WARNING_DAYS
          ? `The license expires on ${formatDate(payload.expiresAt)} (in ${daysLeft} day${daysLeft === 1 ? '' : 's'}). Renew it to keep commercial features.`
          : userCount > payload.seats
            ? `This instance has ${userCount} users but the license covers ${payload.seats} seat${payload.seats === 1 ? '' : 's'}. Contact Quillsign to add seats.`
            : undefined
      return {
        plan: payload.plan,
        source: 'license',
        seats: payload.seats,
        license: { licensee: payload.licensee, plan: payload.plan, seats: payload.seats, expiresAt: payload.expiresAt },
        features: licenseFeatureOverrides(payload, COMMERCIAL_FEATURES),
        ...(warning ? { warning } : {}),
      }
    },
  }
}
