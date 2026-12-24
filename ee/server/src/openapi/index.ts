import type { ApiFragment } from '@quillsign/server/plugin-api'
import { analyticsFragment } from './analytics'
import { brandingFragment } from './branding'
import { bulkSendFragment } from './bulk-send'
import { embeddedFragment } from './embedded'
import { orgAuditFragment } from './org-audit'
import { retentionFragment } from './retention'
import { smsFragment } from './sms'
import { ssoFragment } from './sso'
import { teamsFragment } from './teams'

// API description of every route the ee plugin mounts (QuillsignPlugin.openapi; decision platform:openapi).
// One file per feature; the community contract test (apps/server/src/modules/openapi/openapi.test.ts) fails when
// a mounted ee route is missing here. Request schemas should be the zod validators the routes use.
const FRAGMENTS: ApiFragment[] = [
  brandingFragment, teamsFragment, bulkSendFragment, embeddedFragment, smsFragment, ssoFragment, orgAuditFragment, analyticsFragment, retentionFragment,
]

/** Merge schema maps; a name defined by two features would silently shadow the other, so refuse it. */
function merge(maps: (ApiFragment['requestSchemas'] | undefined)[]): NonNullable<ApiFragment['requestSchemas']> {
  const out: NonNullable<ApiFragment['requestSchemas']> = {}
  for (const map of maps) {
    for (const [name, schema] of Object.entries(map ?? {})) {
      if (name in out && out[name] !== schema) throw new Error(`ee openapi: schema "${name}" is defined by two features`)
      out[name] = schema
    }
  }
  return out
}

export const eeOpenApi: ApiFragment = {
  operations: FRAGMENTS.flatMap((f) => f.operations),
  requestSchemas: merge(FRAGMENTS.map((f) => f.requestSchemas)),
  responseSchemas: merge(FRAGMENTS.map((f) => f.responseSchemas)),
}
