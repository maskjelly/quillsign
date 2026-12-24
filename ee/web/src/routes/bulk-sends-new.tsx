import { lazyPage } from '../bulk-send/lazyPage'

// Bulk send: template -> CSV -> validation report -> confirm & start (?templateId= preselects a template).
export const path = '/bulk-sends/new'
export default lazyPage(() => import('../bulk-send/NewBulkSendPage'))
