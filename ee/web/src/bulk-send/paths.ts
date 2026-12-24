// Routes of the bulk send screens (registered by ee/web/src/routes/bulk-sends*.tsx).
export const BULK_SENDS_PATH = '/bulk-sends'
export const NEW_BULK_SEND_PATH = '/bulk-sends/new'
export const BULK_SEND_PATH = '/bulk-sends/:id'
export const bulkSendPath = (id: string) => `/bulk-sends/${encodeURIComponent(id)}`
export const newBulkSendPath = (templateId?: string) =>
  templateId ? `${NEW_BULK_SEND_PATH}?templateId=${encodeURIComponent(templateId)}` : NEW_BULK_SEND_PATH
/** Template library (owned by the templates feature, task #118). */
export const TEMPLATES_PATH = '/templates'
