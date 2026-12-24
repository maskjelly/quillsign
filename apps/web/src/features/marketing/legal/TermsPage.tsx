import terms from '../../../../../../docs/legal/TERMS.md?raw'
import { LegalDocumentPage } from './LegalDocumentPage'

// /terms renders docs/legal/TERMS.md (decision executive:legal-docs), bundled at build time.
export default function TermsPage() {
  return <LegalDocumentPage source={terms} path="/terms" />
}
