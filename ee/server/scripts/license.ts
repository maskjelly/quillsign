// License key tooling (task #10).
//
//   pnpm --filter @quillsign/ee-server license:issue -- --licensee "Acme Corp" --seats 25 [--days 365] [--features branding,sso] [--key path/to/private.pem]
//   pnpm --filter @quillsign/ee-server license:keygen
//
// issue: prints a qsl1 license key. Defaults to the committed DEV signing key (ee/server/dev/license-dev.private.pem),
//        which only non-production servers trust. Put the key in QUILLSIGN_LICENSE_KEY.
// keygen: prints a new Ed25519 key pair: the private key (PEM) for the company secret store and the
//        public key (base64 SPKI) for PRODUCTION_PUBLIC_KEY in src/licensing/keys.ts or QUILLSIGN_LICENSE_PUBLIC_KEY (non-prod).
import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { FEATURE_KEYS, type FeatureKey } from '@quillsign/core/plans'
import { encodeLicense } from '../src/licensing/license'

const here = path.dirname(fileURLToPath(import.meta.url))
export const DEV_PRIVATE_KEY_PATH = path.join(here, '..', 'dev', 'license-dev.private.pem')

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

function issue(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      licensee: { type: 'string' },
      seats: { type: 'string', default: '25' },
      days: { type: 'string', default: '365' },
      features: { type: 'string' },
      key: { type: 'string' },
      id: { type: 'string' },
    },
  })
  if (!values.licensee) fail('--licensee is required, e.g. --licensee "Acme Corp"')
  const seats = Number(values.seats)
  const days = Number(values.days)
  if (!Number.isInteger(seats) || seats < 1) fail('--seats must be a positive integer')
  if (!Number.isFinite(days) || days <= 0) fail('--days must be a positive number')
  let features: FeatureKey[] | undefined
  if (values.features) {
    const list = values.features.split(',').map((f) => f.trim()).filter(Boolean)
    const unknown = list.filter((f) => !(FEATURE_KEYS as readonly string[]).includes(f))
    if (unknown.length) fail(`Unknown feature keys: ${unknown.join(', ')}. Known: ${FEATURE_KEYS.join(', ')}`)
    features = list as FeatureKey[]
  }
  const keyPath = values.key ? path.resolve(values.key) : DEV_PRIVATE_KEY_PATH
  const now = new Date()
  const license = encodeLicense(
    {
      ...(values.id ? { id: values.id } : {}),
      licensee: values.licensee,
      plan: 'enterprise',
      seats,
      ...(features ? { features } : {}),
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + days * 86_400_000).toISOString(),
    },
    readFileSync(keyPath, 'utf8'),
  )
  if (!values.key) console.error('Signed with the DEV key: valid only on servers where NODE_ENV is not production.')
  console.log(license)
}

function keygen() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  console.log('# Private key (keep secret, never commit):')
  console.log(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim())
  console.log('# Public key (base64 SPKI) for PRODUCTION_PUBLIC_KEY / QUILLSIGN_LICENSE_PUBLIC_KEY:')
  console.log(publicKey.export({ type: 'spki', format: 'der' }).toString('base64'))
}

const [command, ...rest] = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'))
if (command === 'issue') issue(rest.filter((a) => a !== '--'))
else if (command === 'keygen') keygen()
else fail('Usage: license.ts issue --licensee "Acme Corp" [--seats 25] [--days 365] [--features a,b] [--key private.pem] | keygen')
