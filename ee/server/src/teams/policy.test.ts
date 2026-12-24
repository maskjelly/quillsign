import type { WorkspaceRole } from '@quillsign/core'
import { describe, expect, it } from 'vitest'
import { canChangeRole, canInvite, canLeave, canRemove, envelopeAccessForRole } from './policy'

const ROLES: WorkspaceRole[] = ['owner', 'admin', 'member', 'viewer']
const ok = (v: { ok: boolean }) => v.ok
const actor = (role: WorkspaceRole) => ({ userId: 'usr_actor', role })
const target = (role: WorkspaceRole) => ({ userId: 'usr_target', role })

describe('teams permissions matrix (pure)', () => {
  it('invite: owners any role, admins up to admin, members and viewers never', () => {
    const table = ROLES.map((a) => [a, (['admin', 'member', 'viewer'] as const).map((r) => ok(canInvite(a, r)))])
    expect(table).toEqual([
      ['owner', [true, true, true]],
      ['admin', [true, true, true]],
      ['member', [false, false, false]],
      ['viewer', [false, false, false]],
    ])
  })

  it('change role of someone else: [actor][target] -> allowed new roles', () => {
    const allowed = (a: WorkspaceRole, t: WorkspaceRole) => ROLES.filter((n) => n !== t && ok(canChangeRole(actor(a), target(t), n, 2)))
    expect(allowed('owner', 'owner')).toEqual(['admin', 'member', 'viewer'])
    expect(allowed('owner', 'viewer')).toEqual(['owner', 'admin', 'member'])
    expect(allowed('admin', 'owner')).toEqual([])
    expect(allowed('admin', 'admin')).toEqual([])
    expect(allowed('admin', 'member')).toEqual(['admin', 'viewer'])
    expect(allowed('admin', 'viewer')).toEqual(['admin', 'member'])
    for (const t of ROLES) {
      expect(allowed('member', t)).toEqual([])
      expect(allowed('viewer', t)).toEqual([])
    }
  })

  it('anyone may step down but never raise their own role', () => {
    const me = (role: WorkspaceRole) => ({ userId: 'usr_me', role })
    expect(ok(canChangeRole(me('admin'), me('admin'), 'member', 1))).toBe(true)
    expect(ok(canChangeRole(me('member'), me('member'), 'viewer', 1))).toBe(true)
    expect(canChangeRole(me('member'), me('member'), 'admin', 1)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(canChangeRole(me('admin'), me('admin'), 'owner', 1)).toMatchObject({ ok: false, code: 'forbidden' })
  })

  it('the last owner cannot be demoted, removed or leave', () => {
    const me = { userId: 'usr_me', role: 'owner' as const }
    expect(canChangeRole(me, me, 'admin', 1)).toMatchObject({ ok: false, code: 'invalid_state' })
    expect(canLeave('owner', 1)).toMatchObject({ ok: false, code: 'invalid_state' })
    expect(ok(canLeave('owner', 2))).toBe(true)
    expect(ok(canChangeRole(me, me, 'admin', 2))).toBe(true)
    for (const r of ['admin', 'member', 'viewer'] as const) expect(ok(canLeave(r, 1))).toBe(true)
  })

  it('remove: [actor][target]', () => {
    const table = ROLES.map((a) => [a, ROLES.map((t) => ok(canRemove(actor(a), target(t), 2)))])
    expect(table).toEqual([
      ['owner', [true, true, true, true]],
      ['admin', [false, false, true, true]],
      ['member', [false, false, false, false]],
      ['viewer', [false, false, false, false]],
    ])
    expect(canRemove(actor('owner'), { userId: 'usr_actor', role: 'member' }, 2)).toMatchObject({ ok: false })
  })

  it('envelope access per role and member setting', () => {
    const row = (setting: 'edit_all' | 'view_all' | 'own') => ROLES.map((r) => envelopeAccessForRole(r, setting))
    const full = { seeAll: true, editAll: true }
    const readAll = { seeAll: true, editAll: false }
    expect(row('edit_all')).toEqual([full, full, full, readAll])
    expect(row('view_all')).toEqual([full, full, readAll, readAll])
    expect(row('own')).toEqual([full, full, { seeAll: false, editAll: false }, readAll])
  })
})
