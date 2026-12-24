import { lazyPage } from '../bulk-send/lazyPage'

// Bulk send: one batch with live progress, per-row results, cancel/resume and its event log.
export const path = '/bulk-sends/:id'
export default lazyPage(() => import('../bulk-send/BulkSendDetailPage'))
