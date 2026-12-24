import type { DocumentInfo, Template, TemplateFieldInput, TemplateRoleInput } from '@quillsign/core'
import type { RecipientRole } from '@quillsign/core'
import { useSyncExternalStore } from 'react'
import { isApiClientError } from '../../../lib/api'
import type { DraftField, DraftRecipient } from '../../composer/model'
import type { SaveStatus } from '../../composer/store'
import { putTemplateFields, putTemplateRoles, updateTemplate } from '../api'

// The template editor's draft store. Same contract as the composer's ComposerStore (DESIGN §5.6:
// debounced auto-save, "Saving…" / "Saved" / "Couldn't save, retrying", never a modal), with roles
// instead of recipients. Fields reuse the composer's DraftField with `recipientKey` = role key, so the
// composer's Fields step works unchanged (it only needs `draft.fields` + `setFields`).

export interface TemplateMeta {
  title: string
  subject: string
  message: string
  /** null = the instance default when an envelope is created. */
  expiryDays: number | null
}

export interface DraftRole {
  key: string
  id?: string
  name: string
  role: RecipientRole
  routingOrder: number
  colorIndex: number
}

export interface TemplateDraft {
  templateId: string
  meta: TemplateMeta
  documents: DocumentInfo[]
  roles: DraftRole[]
  fields: DraftField[]
}

export interface TemplateSnapshot {
  draft: TemplateDraft
  status: SaveStatus
  problem: string | null
}

type Part = 'meta' | 'roles' | 'fields'
const DEBOUNCE_MS = 700
const RETRY_MS = [2000, 5000, 10000, 20000]
const round = (n: number) => Math.round(n * 100) / 100

export const roleNameKey = (name: string) => name.trim().toLowerCase()

/** Roles with a name, unique case-insensitively, can be saved (server rule). */
export function roleProblems(roles: DraftRole[]): Map<string, string> {
  const out = new Map<string, string>()
  const seen = new Map<string, number>()
  for (const r of roles) seen.set(roleNameKey(r.name), (seen.get(roleNameKey(r.name)) ?? 0) + 1)
  for (const r of roles) {
    if (!r.name.trim()) out.set(r.key, 'Name the role, e.g. Client')
    else if ((seen.get(roleNameKey(r.name)) ?? 0) > 1) out.set(r.key, 'Each role needs a different name')
  }
  return out
}

/**
 * Signer roles as composer recipients, for the shared Fields step. The step lists only "complete"
 * recipients (name + valid email); roles have no email, so a reserved, never-sent `.invalid` address
 * stands in. Names are always shown first, so it is never visible.
 */
export function rolesAsRecipients(roles: DraftRole[]): DraftRecipient[] {
  return roles.map((r, i) => ({
    key: r.key,
    id: r.id,
    name: r.name.trim(),
    email: `role-${i + 1}@template.invalid`,
    role: r.role,
    routingOrder: r.routingOrder,
    colorIndex: r.colorIndex,
    hasAccessCode: false,
  }))
}

function draftFromTemplate(t: Template): TemplateDraft {
  return {
    templateId: t.id,
    meta: { title: t.title, subject: t.subject ?? '', message: t.message ?? '', expiryDays: t.expiryDays },
    documents: [...t.documents].sort((a, b) => a.position - b.position),
    roles: [...t.roles]
      .sort((a, b) => a.routingOrder - b.routingOrder)
      .map((r) => ({ key: r.id, id: r.id, name: r.name, role: r.role, routingOrder: r.routingOrder, colorIndex: r.colorIndex })),
    fields: t.fields.map((f) => ({
      key: f.id,
      id: f.id,
      recipientKey: f.roleId,
      documentId: f.documentId,
      kind: f.kind,
      page: f.page,
      x: f.x,
      y: f.y,
      w: f.w,
      h: f.h,
      required: f.required,
      label: f.label,
      fontSize: f.fontSize,
    })),
  }
}

export class TemplateStore {
  private snap: TemplateSnapshot
  private listeners = new Set<() => void>()
  private version: Record<Part, number> = { meta: 0, roles: 0, fields: 0 }
  private saved: Record<Part, number> = { meta: 0, roles: 0, fields: 0 }
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private attempt = 0

  constructor(t: Template) {
    this.snap = { draft: draftFromTemplate(t), status: 'saved', problem: null }
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getSnapshot = () => this.snap
  get draft() {
    return this.snap.draft
  }

  private set(next: Partial<TemplateSnapshot>) {
    this.snap = { ...this.snap, ...next }
    for (const l of this.listeners) l()
  }
  private setDraft(draft: TemplateDraft) {
    this.set({ draft })
  }

  private update(fn: (d: TemplateDraft) => TemplateDraft, parts: Part[]) {
    this.setDraft(fn(this.snap.draft))
    for (const p of parts) this.version[p]++
    if (this.snap.status !== 'closed') {
      this.set({ status: this.snap.status === 'saving' ? 'saving' : 'pending' })
      this.schedule(DEBOUNCE_MS)
    }
  }

  setMeta(patch: Partial<TemplateMeta>) {
    this.update((d) => ({ ...d, meta: { ...d.meta, ...patch } }), ['meta'])
  }
  setRoles(fn: (rs: DraftRole[]) => DraftRole[]) {
    this.update((d) => {
      const roles = fn(d.roles)
      // Fields of removed roles (or roles turned into cc) go too, as on the server.
      const signerKeys = new Set(roles.filter((r) => r.role === 'signer').map((r) => r.key))
      return { ...d, roles, fields: d.fields.filter((f) => signerKeys.has(f.recipientKey)) }
    }, ['roles', 'fields'])
  }
  setFields(fn: (fs: DraftField[]) => DraftField[]) {
    this.update((d) => ({ ...d, fields: fn(d.fields) }), ['fields'])
  }

  /** Server-confirmed documents after an upload/delete/reorder (documents are not auto-saved). */
  applyDocuments(documents: DocumentInfo[]) {
    const docs = [...documents].sort((a, b) => a.position - b.position)
    const ids = new Set(docs.map((d) => d.id))
    this.setDraft({ ...this.snap.draft, documents: docs, fields: this.snap.draft.fields.filter((f) => ids.has(f.documentId)) })
  }

  private dirty() {
    return (['meta', 'roles', 'fields'] as Part[]).some((p) => this.version[p] !== this.saved[p])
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
      if (this.snap.status === 'closed') throw new Error(this.snap.problem ?? 'This template can no longer be edited.')
      await this.run()
      if (this.snap.status === 'blocked' || this.snap.status === 'retrying') throw new Error(this.snap.problem ?? 'Couldn’t save.')
    }
  }

  private run(): Promise<void> {
    if (this.running) return this.running.then(() => (this.dirty() ? this.run() : undefined))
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
      if (blocked) this.set({ status: 'blocked', problem: blocked })
      else if (this.dirty()) {
        this.set({ status: 'pending', problem: null })
        this.schedule(DEBOUNCE_MS)
      } else this.set({ status: 'saved', problem: null })
    } catch (err) {
      if (isApiClientError(err) && err.status === 404) {
        this.set({ status: 'closed', problem: 'This template was deleted, so it can’t be edited anymore.' })
        return
      }
      if (isApiClientError(err) && err.code === 'validation_failed') {
        this.set({ status: 'blocked', problem: err.message })
        return
      }
      const delay = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)]!
      this.attempt++
      this.set({ status: 'retrying', problem: 'Couldn’t save, retrying' })
      this.schedule(delay)
    }
  }

  private async saveParts(): Promise<string | null> {
    const id = this.snap.draft.templateId
    let blocked: string | null = null

    if (this.version.meta !== this.saved.meta) {
      const v = this.version.meta
      const m = this.snap.draft.meta
      await updateTemplate(id, {
        title: m.title.trim() || 'Untitled template',
        subject: m.subject.trim() || null,
        message: m.message.trim() || null,
        expiryDays: m.expiryDays,
      })
      this.saved.meta = v
    }

    if (this.version.roles !== this.saved.roles) {
      const v = this.version.roles
      const rows = this.snap.draft.roles
      // A full-replace PUT would drop a saved role that's mid-edit (and its fields): hold until valid.
      if (roleProblems(rows).size) blocked = 'Give every role its own name to save'
      else {
        const body: TemplateRoleInput[] = rows.map((r) => ({
          ...(r.id ? { id: r.id } : {}),
          name: r.name.trim(),
          role: r.role,
          routingOrder: r.routingOrder,
          colorIndex: r.colorIndex,
        }))
        const tpl = await putTemplateRoles(id, { roles: body })
        this.mergeRoles(tpl)
        this.saved.roles = v
      }
    }

    if (this.version.fields !== this.saved.fields) {
      const v = this.version.fields
      const d = this.snap.draft
      const idOf = new Map(d.roles.filter((r) => r.id && r.role === 'signer').map((r) => [r.key, r.id!]))
      const sendable = d.fields.filter((f) => idOf.has(f.recipientKey))
      const body: TemplateFieldInput[] = sendable.map((f) => ({
        ...(f.id ? { id: f.id } : {}),
        roleId: idOf.get(f.recipientKey)!,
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
      const tpl = await putTemplateFields(id, { fields: body })
      this.mergeFields(sendable, tpl)
      if (sendable.length === d.fields.length) this.saved.fields = v
      else blocked ??= 'Some fields wait for their role to be saved'
    }
    return blocked
  }

  /** Patch server ids and colours into the live rows; new roles match by (unique) name. */
  private mergeRoles(t: Template) {
    const byName = new Map(t.roles.map((r) => [roleNameKey(r.name), r]))
    const byId = new Map(t.roles.map((r) => [r.id, r]))
    this.setDraft({
      ...this.snap.draft,
      roles: this.snap.draft.roles.map((r) => {
        const s = (r.id && byId.get(r.id)) || byName.get(roleNameKey(r.name))
        return s ? { ...r, id: s.id, colorIndex: s.colorIndex } : r
      }),
    })
  }

  /** New fields get their server ids: nearest server field of the same document, page and kind. */
  private mergeFields(sent: DraftField[], t: Template) {
    const known = new Set(sent.filter((f) => f.id).map((f) => f.id!))
    const fresh = t.fields.filter((f) => !known.has(f.id))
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
    this.setDraft({ ...this.snap.draft, fields: this.snap.draft.fields.map((f) => (ids.has(f.key) ? { ...f, id: ids.get(f.key) } : f)) })
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer)
  }
}

export function useTemplateStore(store: TemplateStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}
