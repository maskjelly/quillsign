// Storage key rules and layout (docs/ARCHITECTURE.md §2).

export const STORAGE_KEY_RE = /^[a-z0-9_]+(\/[a-z0-9_.-]+)*$/

/** Rejects anything that is not a server-generated key (no '..', no absolute paths, no backslashes). */
export function assertStorageKey(key: string): void {
  if (!STORAGE_KEY_RE.test(key) || key.split('/').some((part) => part === '.' || part === '..' || part.includes('..'))) {
    throw new Error(`Invalid storage key: ${JSON.stringify(key)}`)
  }
}

/** Key layout helpers, so modules never build keys by hand. */
export const storageKeys = {
  document: (envelopeId: string, documentId: string) => `documents/${envelopeId}/${documentId}.pdf`,
  completed: (envelopeId: string) => `completed/${envelopeId}.pdf`,
  certificate: (envelopeId: string) => `certificates/${envelopeId}.pdf`,
  signature: (envelopeId: string, signatureId: string) => `signatures/${envelopeId}/${signatureId}.png`,
  /** One immutable key per logo revision (never overwritten; superseded revisions are deleted). */
  brandingLogo: (workspaceId: string, revision: string, ext: 'png' | 'jpg') => `branding/${workspaceId}/logo-${revision}.${ext}`,
  templateDocument: (templateId: string, documentId: string) => `templates/${templateId}/${documentId}.pdf`,
}
