import { REQUEST_SCHEMAS } from '../components/requests'
import { RESPONSE_SCHEMAS } from '../components/responses'
import type { ApiFragment } from '../types'
import { accountOperations } from './account'
import { auditOperations } from './audit'
import { envelopeOperations } from './envelopes'
import { metaOperations } from './meta'
import { platformOperations } from './platform'
import { signingOperations } from './signing'
import { webhooksFragment } from './webhooks'
import { remindersFragment } from './reminders'
import { retentionFragment } from './retention'
import { privacyFragment } from './privacy'
import { opsFragment } from './ops'
import { templatesFragment } from './templates'
import { signRelayFragment } from './sign-relay'
import { sealFragment } from './seal'

// Community API description. New area? Add paths/<area>.ts exporting an ApiFragment (operations plus any
// zod schemas they need) and list it below. Commercial routes are described by the ee plugin's own fragment
// (QuillsignPlugin.openapi). openapi.test.ts fails when the server mounts a route nobody describes.
export const COMMUNITY_FRAGMENTS: ApiFragment[] = [
  {
    operations: [
      ...envelopeOperations,
      ...auditOperations,
      ...signingOperations,
      ...platformOperations,
      ...accountOperations,
      ...metaOperations,
    ],
    requestSchemas: REQUEST_SCHEMAS,
    responseSchemas: RESPONSE_SCHEMAS,
  },
  webhooksFragment,
  templatesFragment,
  remindersFragment,
  retentionFragment,
  opsFragment,
  privacyFragment,
  signRelayFragment,
  sealFragment,
]
