import type { EmbeddedSignerEvent, EmbeddedSignerMessage, EnvelopeStatus, SignerView } from '@quillsign/core'
import { createContext, useContext, useMemo } from 'react'

// Embedded signing (ee, docs/EMBEDDING.md §6, task #159). When the signer page is opened from an embedded session,
// SignerView.embedded = { protocol: 1, messageOrigins } and the page:
//   - hides app chrome and links that leave the page (EmbeddedContext; consent, decline, downloads and
//     "Secured by Quillsign" stay),
//   - posts EmbeddedSignerMessage to window.parent, once per event per page load, with an explicit target origin for
//     each exact allowed origin. Never '*': a message posted to an origin the parent does not have is dropped by the
//     browser, so the host only ever receives events when it is one of the origins the sender configured.
// The page never listens for messages from the host.

/** True while the signer page runs inside an embedded session (hide chrome, no links that leave the page). */
export const EmbeddedContext = createContext(false)
export const useEmbedded = () => useContext(EmbeddedContext)

/** Something with postMessage: window.parent in the browser, a spy in tests. */
export interface HostWindow {
  postMessage(message: unknown, targetOrigin: string): void
}

/**
 * The origins to post to: exact http(s) origins only (scheme://host[:port], no path, no wildcard), deduplicated.
 * Anything else, including '*' and 'https://*.example.com', is dropped.
 */
export function messageTargets(origins: readonly unknown[] | null | undefined): string[] {
  const out: string[] = []
  for (const o of origins ?? []) {
    if (typeof o !== 'string' || o.includes('*')) continue
    let url: URL
    try {
      url = new URL(o)
    } catch {
      continue
    }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== o.replace(/\/$/, '')) continue
    if (!out.includes(url.origin)) out.push(url.origin)
  }
  return out
}

export interface EmbeddedExtra {
  envelopeStatus?: EnvelopeStatus
  code?: string
  message?: string
}

export interface EmbeddedHost {
  /** The page was opened from an embedded session. */
  readonly active: boolean
  /** Post `event` to every allowed origin, unless it was already posted during this page load. */
  post(event: EmbeddedSignerEvent, extra?: EmbeddedExtra): void
}

type ViewIds = Pick<SignerView, 'embedded'> & { envelope: { id: string }; recipient: { id: string } }

/** Testable core of useEmbeddedHost: `sent` remembers events already posted (once per page load). */
export function createEmbeddedHost(view: ViewIds | null | undefined, parent: HostWindow | null, sent: Set<EmbeddedSignerEvent>): EmbeddedHost {
  const embedding = view?.embedded
  const active = !!embedding && embedding.protocol === 1
  const targets = active ? messageTargets(embedding.messageOrigins) : []
  return {
    active,
    post(event, extra = {}) {
      if (!active || !view || sent.has(event)) return
      sent.add(event)
      if (!parent) return
      const msg: EmbeddedSignerMessage = {
        source: 'quillsign',
        protocol: 1,
        event,
        envelopeId: view.envelope.id,
        recipientId: view.recipient.id,
        ...(extra.envelopeStatus !== undefined && { envelopeStatus: extra.envelopeStatus }),
        ...(extra.code !== undefined && { code: extra.code }),
        ...(extra.message !== undefined && { message: extra.message }),
      }
      for (const origin of targets) {
        try {
          parent.postMessage(msg, origin)
        } catch {
          // A malformed origin throws SyntaxError; messageTargets already filters those. Never fall back to '*'.
        }
      }
    },
  }
}

/** The 'error' payload for a failed API call: its stable ApiError code, else 'load_failed'. */
export function errorExtra(err: unknown, fallback = 'load_failed'): EmbeddedExtra {
  const code = err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : fallback
  const message = err instanceof Error && err.message ? err.message : undefined
  return { code, ...(message && { message }) }
}

/** Events already posted during this page load (module state survives StrictMode remounts, not reloads). */
const sentThisLoad = new Set<EmbeddedSignerEvent>()

function parentWindow(): HostWindow | null {
  if (typeof window === 'undefined' || window.parent === window) return null
  return window.parent
}

/** The host channel for the current view (inactive unless the view carries SignerView.embedded). */
export function useEmbeddedHost(view: ViewIds | null | undefined): EmbeddedHost {
  const envelopeId = view?.envelope.id
  const recipientId = view?.recipient.id
  const embedded = view?.embedded
  return useMemo(
    () => createEmbeddedHost(envelopeId && recipientId ? { envelope: { id: envelopeId }, recipient: { id: recipientId }, embedded } : null, parentWindow(), sentThisLoad),
    [envelopeId, recipientId, embedded],
  )
}
