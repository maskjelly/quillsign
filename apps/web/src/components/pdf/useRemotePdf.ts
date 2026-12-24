import { useQuery } from '@tanstack/react-query'
import { openPdf, type PDFDocumentProxy } from '../../lib/pdf'

/**
 * Fetch a PDF from a same-origin API URL (cookie auth) and open it with pdf.js. Cached per URL for
 * the session so moving between builder steps or detail views never re-downloads.
 */
export function useRemotePdf(url: string | null) {
  return useQuery<PDFDocumentProxy>({
    queryKey: ['pdf', url],
    enabled: !!url,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    queryFn: async ({ signal }) => {
      const res = await fetch(url!, { credentials: 'same-origin', signal })
      if (!res.ok) throw new Error(`Couldn’t load the document (${res.status}).`)
      return openPdf(new Uint8Array(await res.arrayBuffer()))
    },
  })
}
