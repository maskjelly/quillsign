import disclosure from '../../../../../../docs/legal/ESIGN_DISCLOSURE.md?raw'
import { LegalDocumentPage } from './LegalDocumentPage'

// /esign-disclosure renders docs/legal/ESIGN_DISCLOSURE.md (decision executive:legal-docs), bundled at build time.
export default function EsignDisclosurePage() {
  return <LegalDocumentPage source={disclosure} path="/esign-disclosure" />
}
