import { describe, expect, it, vi } from 'vitest'
import { createTestApp } from '../testing/index'
import { ORG_EVENT_TYPES, ORG_EVENT_TYPE_RE, recordOrgEvent, type OrgEvent } from './org-audit'

// Community side of the org audit seam (decision commercial:org-audit): a no-op by default, never throws.

describe('recordOrgEvent', () => {
  it('is a no-op in Community and never fails the caller when the hook throws', async () => {
    const t = await createTestApp()
    try {
      await expect(
        recordOrgEvent(t.deps, { workspaceId: 'ws_x', type: 'api_key.created', actor: { type: 'system', label: 'Quillsign' } }),
      ).resolves.toBeUndefined()

      const seen: OrgEvent[] = []
      t.deps.hooks.orgAudit = { record: async (e) => void seen.push(e) }
      await recordOrgEvent(t.deps, { workspaceId: 'ws_x', type: 'plan.changed', actor: { type: 'system', label: 'Quillsign' } })
      expect(seen[0]).toMatchObject({ type: 'plan.changed', occurredAt: t.clock() })

      const error = vi.spyOn(t.deps.log, 'error')
      t.deps.hooks.orgAudit = { record: async () => Promise.reject(new Error('db down')) }
      await expect(
        recordOrgEvent(t.deps, { workspaceId: 'ws_x', type: 'plan.changed', actor: { type: 'system', label: 'Quillsign' } }),
      ).resolves.toBeUndefined()
      expect(error).toHaveBeenCalledWith('org audit event not recorded', expect.objectContaining({ type: 'plan.changed' }))
    } finally {
      await t.close()
    }
  })

  it('lists only well-formed event types', () => {
    for (const type of ORG_EVENT_TYPES) expect(type).toMatch(ORG_EVENT_TYPE_RE)
    expect(new Set(ORG_EVENT_TYPES).size).toBe(ORG_EVENT_TYPES.length)
  })
})
