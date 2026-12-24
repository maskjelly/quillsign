import privacy from '../../../../../../docs/legal/PRIVACY.md?raw'
import { LegalDocumentPage } from './LegalDocumentPage'

// /privacy renders docs/legal/PRIVACY.md (decision executive:legal-docs), bundled at build time.
export default function PrivacyPage() {
  return <LegalDocumentPage source={privacy} path="/privacy" />
}
