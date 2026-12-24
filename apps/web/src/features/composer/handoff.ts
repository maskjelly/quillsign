// Quick Sign -> composer handoff (docs/ARCHITECTURE.md §12): module-level, in-memory only.
// Quick Sign puts the open PDF here ONLY after the user chose "Send for signature" (and signed in if
// needed); the composer shows "Upload <name> to send it for signature?" and takes it once on confirm
// or discard. Nothing is persisted. This file must not import lib/api (Quick Sign imports it).
export interface HandoffDocument { filename: string; bytes: Uint8Array }

let pending: HandoffDocument | null = null

export function offerDocument(doc: HandoffDocument) {
  pending = doc
}

/** Look without consuming (safe under React StrictMode double renders). */
export function peekDocument(): HandoffDocument | null {
  return pending
}

export function takeDocument(): HandoffDocument | null {
  const doc = pending
  pending = null
  return doc
}
