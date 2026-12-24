// Quick Sign -> composer handoff (docs/ARCHITECTURE.md §12): module-level, in-memory only.
// Quick Sign puts the open PDF here ONLY after the user chose "Send for signature", is signed in and
// confirmed the upload. The composer takes it once. Nothing is persisted.
export interface HandoffDocument { filename: string; bytes: Uint8Array }

let pending: HandoffDocument | null = null

export function offerDocument(doc: HandoffDocument) {
  pending = doc
}

export function takeDocument(): HandoffDocument | null {
  const doc = pending
  pending = null
  return doc
}
