import { Layers } from 'lucide-react'
import { lazyPage } from '../bulk-send/lazyPage'

// Bulk send (ee feature 'bulk_send', Team; task #130): list of batches. Loaded by apps/web/src/app/ee.ts.
export const path = '/bulk-sends'
export const nav = { label: 'Bulk send', section: 'main' as const, icon: <Layers />, order: 20, feature: 'bulk_send' as const }
export default lazyPage(() => import('../bulk-send/BulkSendListPage'))
