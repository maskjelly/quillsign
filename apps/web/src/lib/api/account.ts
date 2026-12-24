import type { AccountDeletionPreview, DeleteAccountRequest } from '@quillsign/core'
import { api, buildUrl } from './client'

// Privacy rights (task #113). The export is a plain GET download (session cookie), so the UI links to it.
export const ACCOUNT_EXPORT_URL = buildUrl('/account/export')
export const getAccountDeletionPreview = () => api.get<AccountDeletionPreview>('/account/deletion')
export const deleteAccount = (body: DeleteAccountRequest) => api.del<void>('/account', undefined, body)
