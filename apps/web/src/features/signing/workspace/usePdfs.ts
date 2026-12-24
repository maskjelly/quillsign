import type { DocumentInfo } from '@quillsign/core'
import { useQueries } from '@tanstack/react-query'
import { openPdf, type PDFDocumentProxy } from '../../../lib/pdf'
import type { SignerApi } from '../signerApi'

export interface LoadedDoc {
  info: DocumentInfo
  pdf: PDFDocumentProxy | undefined
  error: unknown
  retry: () => void
}

export const pdfKey = (token: string, docId: string) => ['signer-pdf', token, docId] as const

/** Opens every document of the request with pdf.js (cached per token + document for the session). */
export function useSignerPdfs(api: SignerApi, token: string, documents: DocumentInfo[]): LoadedDoc[] {
  const results = useQueries({
    queries: documents.map((d) => ({
      queryKey: pdfKey(token, d.id),
      queryFn: async ({ signal }: { signal: AbortSignal }) => openPdf(await api.documentBytes(d.id, signal)),
      staleTime: Infinity,
      gcTime: 30 * 60_000,
      structuralSharing: false,
      retry: 1,
    })),
  })
  return documents.map((info, i) => ({
    info,
    pdf: results[i]?.data,
    error: results[i]?.error ?? null,
    retry: () => void results[i]?.refetch(),
  }))
}

/** Saves an original document to the device (fetched, never navigated to: the token stays out of history). */
export async function downloadOriginal(api: SignerApi, doc: DocumentInfo) {
  const bytes = await api.documentBytes(doc.id)
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
  const a = document.createElement('a')
  a.href = url
  a.download = doc.filename.toLowerCase().endsWith('.pdf') ? doc.filename : `${doc.filename}.pdf`
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
