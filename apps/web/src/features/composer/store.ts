import type { Envelope, FieldInput, RecipientInput } from '@quillsign/core'
import { useSyncExternalStore } from 'react'
import { isApiClientError, putFields, putRecipients, updateEnvelope } from '../../lib/api'
import {
  draftFromEnvelope,
  isCompleteRecipient,
  type DraftField,
  type DraftMeta,
  type DraftRecipient,
  type DraftState,
} from './model'

// The builder's draft store: local state + serial, debounced auto-save (DESIGN §5.6: "Saving…",
// "Saved", "Couldn't save, retrying"; never a modal). Each part (meta, recipients, fields) has a
// version counter; a save sends a snapshot and only patches server ids back into the live state,
// so edits made while a request is in flight are never lost.

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'retrying' | 'blocked' | 'closed'
type Part = 'meta' | 'recipients' | 'fields'

const DEBOUNCE_MS = 700
const RETRY_MS = [2000, 5000, 10000, 20000]

export interface StoreSnapshot {
  draft: DraftState
  status: SaveStatus
  /** Why the last save could not run or failed (shown next to the status). */
  problem: string | null
}

export class ComposerStore {
  private snap: StoreSnapshot
  private listeners = new Set<() => void>()
  private version: Record<Part, number> = { meta: 0, recipients: 0, fields: 0 }
  private saved: Record<Part, number> = { meta: 0, recipients: 0, fields: 0 }
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private attempt = 0

  constructor(env: Envelope) {
    this.snap = { draft: draftFromEnvelope(env), status: 'saved', problem: null }
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getSnapshot = () => this.snap
  get draft() {
    return this.snap.draft
  }

  private set(next: Partial<StoreSnapshot>) {
    this.snap = { ...this.snap, ...next }
    for (const l of this.listeners) l()
  }

  private setDraft(draft: DraftState) {
    this.set({ draft })
  }

  /** Local edit; marks the given parts dirty and schedules a save. */
  update(fn: (d: DraftState) => DraftState, parts: Part[]) {
    this.setDraft(fn(this.snap.draft))
    for (const p of parts) this.version[p]++
    if (parts.length && this.snap.status !== 'closed') {
      this.set({ status: this.snap.status === 'saving' ? 'saving' : 'pending' })
      this.schedule(DEBOUNCE_MS)
    }
  }

  setMeta(patch: Partial<DraftMeta>) {
    this.update((d) => ({ ...d, meta: { ...d.meta, ...patch } }), ['meta'])
  }
  setRecipients(fn: (rs: DraftRecipient[]) => DraftRecipient[]) {
    this.update((d) => {
      const recipients = fn(d.recipients)
      // Fields of removed recipients (or recipients turned into cc) go too, as on the server.
      const signerKeys = new Set(recipients.filter((r) => r.role === 'signer').map((r) => r.key))
      const fields = d.fields.filter((f) => signerKeys.has(f.recipientKey))
      return { ...d, recipients, fields }
    }, ['recipients', 'fields'])
  }
  setFields(fn: (fs: DraftField[]) => DraftField[]) {
    this.update((d) => ({ ...d, fields: fn(d.fields) }), ['fields'])
  }

  /** Server-confirmed envelope after a document operation (upload/delete/reorder). Documents are not auto-saved. */
  applyDocuments(env: Pick<Envelope, 'documents'>) {
    const documents = [...env.documents].sort((a, b) => a.position - b.position)
    const ids = new Set(documents.map((d) => d.id))
    this.setDraft({ ...this.snap.draft, documents, fields: this.snap.draft.fields.filter((f) => ids.has(f.documentId)) })
  }

  private dirty() {
    return (['meta', 'recipients', 'fields'] as Part[]).some((p) => this.version[p] !== this.saved[p])
  }

  private schedule(ms: number) {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.run()
    }, ms)
  }

  /** Save everything now and wait. Rejects if saving is blocked or failed. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    for (let i = 0; i < 5; i++) {
      if (this.running) await this.running.catch(() => undefined)
      if (!this.dirty()) return
      if (this.snap.status === 'closed') throw new Error(this.snap.problem ?? 'This envelope can no longer be edited.')
      await this.run()
      if (this.snap.status === 'blocked' || this.snap.status === 'retrying') throw new Error(this.snap.problem ?? 'Couldn’t save.')
    }
  }

  private run(): Promise<void> {
    if (this.running) {
      // Another save is in flight: try again once it settles.
      return this.running.then(() => (this.dirty() ? this.run() : undefined))
    }
    if (!this.dirty() || this.snap.status === 'closed') return Promise.resolve()
    this.running = this.saveOnce().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async saveOnce() {
    this.set({ status: 'saving' })
    try {
      const blocked = await this.saveParts()
      this.attempt = 0
      if (blocked) {
        this.set({ status: 'blocked', problem: blocked })
        return
      }
      if (this.dirty()) {
        this.set({ status: 'pending', problem: null })
        this.schedule(DEBOUNCE_MS)
      } else this.set({ status: 'saved', problem: null })
    } catch (err) {
      if (isApiClientError(err) && (err.code === 'invalid_state' || err.status === 404)) {
        this.set({ status: 'closed', problem: 'This envelope was sent or deleted, so it can’t be edited anymore.' })
        return
      }
      if (isApiClientError(err) && (err.code === 'validation_failed' || err.status === 402)) {
        // Not a network blip: retrying the same payload won't help. Wait for the next edit.
        this.set({ status: 'blocked', problem: err.message })
        return
      }
      const delay = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)]!
      this.attempt++
      this.set({ status: 'retrying', problem: 'Couldn’t save, retrying' })
      this.schedule(delay)
    }
  }

  /** Returns a reason string when something could not be saved yet (incomplete rows), else null. */
  private async saveParts(): Promise<string | null> {
    const id = this.snap.draft.envelopeId
    let blocked: string | null = null

    if (this.version.meta !== this.saved.meta) {
      const v = this.version.meta
      const m = this.snap.draft.meta
      await updateEnvelope(id, {
        title: m.title.trim() || 'Untitled envelope',
        subject: m.subject.trim() || null,
        message: m.message.trim() || null,
        expiryDays: m.expiryDays,
      })
      this.saved.meta = v
    }

    if (this.version.recipients !== this.saved.recipients) {
      const v = this.version.recipients
      const rows = this.snap.draft.recipients
      // A saved recipient that is mid-edit (invalid email) would be deleted by the full-replace PUT,
      // with its fields. Hold the save until it is valid again; new incomplete rows just wait locally.
      if (rows.some((r) => r.id && !isCompleteRecipient(r))) {
        blocked = 'Finish the recipient details to save them'
      } else {
        const sendable = rows.filter(isCompleteRecipient)
        const body: RecipientInput[] = sendable.map((r) => ({
          ...(r.id ? { id: r.id } : {}),
          name: r.name.trim(),
          email: r.email.trim(),
          role: r.role,
          routingOrder: r.routingOrder,
          colorIndex: r.colorIndex,
          ...(sendsAccessCode(r) ? { accessCode: r.accessCode } : {}),
        }))
        const env = await putRecipients(id, { recipients: body })
        this.mergeRecipients(sendable, env)
        if (sendable.length === rows.length) this.saved.recipients = v
        else blocked = 'Recipients without a name and valid email aren’t saved yet'
      }
    }

    if (this.version.fields !== this.saved.fields) {
      const v = this.version.fields
      const d = this.snap.draft
      const idOf = new Map(d.recipients.filter((r) => r.id).map((r) => [r.key, r.id!]))
      const sendable = d.fields.filter((f) => idOf.has(f.recipientKey))
      const body: FieldInput[] = sendable.map((f) => ({
        ...(f.id ? { id: f.id } : {}),
        recipientId: idOf.get(f.recipientKey)!,
        documentId: f.documentId,
        kind: f.kind,
        page: f.page,
        x: round(f.x),
        y: round(f.y),
        w: round(f.w),
        h: round(f.h),
        required: f.required,
        label: f.label,
        fontSize: f.fontSize,
      }))
      const env = await putFields(id, { fields: body })
      this.mergeFields(sendable, env)
      if (sendable.length === d.fields.length) this.saved.fields = v
      else blocked ??= 'Some fields wait for their recipient to be saved'
    }
    return blocked
  }

  /** Patch server ids (and server-assigned colour / access-code state) into the live rows. */
  private mergeRecipients(sent: DraftRecipient[], env: Envelope) {
    const known = new Set(sent.filter((r) => r.id).map((r) => r.id!))
    const fresh = env.recipients.filter((r) => !known.has(r.id))
    const byKey = new Map<string, (typeof env.recipients)[number]>()
    for (const r of sent) {
      if (r.id) {
        const s = env.recipients.find((x) => x.id === r.id)
        if (s) byKey.set(r.key, s)
        continue
      }
      const i = fresh.findIndex((x) => x.email.toLowerCase() === r.email.trim().toLowerCase() && x.role === r.role)
      const match = i >= 0 ? fresh.splice(i, 1)[0] : fresh.shift()
      if (match) byKey.set(r.key, match)
    }
    const sentByKey = new Map(sent.map((r) => [r.key, r]))
    this.setDraft({
      ...this.snap.draft,
      recipients: this.snap.draft.recipients.map((r) => {
        const s = byKey.get(r.key)
        if (!s) return r
        const sentRow = sentByKey.get(r.key)
        const pendingCodeUnchanged = !!sentRow && sendsAccessCode(sentRow) && sentRow.accessCode === r.accessCode
        return {
          ...r,
          id: s.id,
          colorIndex: s.colorIndex,
          hasAccessCode: pendingCodeUnchanged ? s.hasAccessCode : r.hasAccessCode,
          accessCode: pendingCodeUnchanged ? undefined : r.accessCode,
        }
      }),
    })
  }

  private mergeFields(sent: DraftField[], env: Envelope) {
    const known = new Set(sent.filter((f) => f.id).map((f) => f.id!))
    const fresh = env.fields.filter((f) => !known.has(f.id))
    const ids = new Map<string, string>()
    for (const f of sent) {
      if (f.id) continue
      let best = -1
      let bestDist = Infinity
      fresh.forEach((s, i) => {
        if (s.documentId !== f.documentId || s.page !== f.page || s.kind !== f.kind) return
        const dist = Math.abs(s.x - f.x) + Math.abs(s.y - f.y)
        if (dist < bestDist) {
          best = i
          bestDist = dist
        }
      })
      if (best >= 0) ids.set(f.key, fresh.splice(best, 1)[0]!.id)
    }
    if (!ids.size) return
    this.setDraft({
      ...this.snap.draft,
      fields: this.snap.draft.fields.map((f) => (ids.has(f.key) ? { ...f, id: ids.get(f.key) } : f)),
    })
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer)
  }
}

const round = (n: number) => Math.round(n * 100) / 100

/** Only complete access-code changes are sent: remove (null) or a code of 4..32 characters. */
const sendsAccessCode = (r: DraftRecipient) => r.accessCode === null || (typeof r.accessCode === 'string' && r.accessCode.length >= 4)

export function useComposerStore(store: ComposerStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}
