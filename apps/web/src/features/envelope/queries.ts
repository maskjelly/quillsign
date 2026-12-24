import { useQuery } from '@tanstack/react-query'
import { getAuditTrail, getEnvelope } from '../../lib/api'
import { getSmsVerification, smsKey } from '../composer/api'
import { getEnvelopeRetention, getLegalHolds, getReminderSchedule } from './api'

// Query keys for one envelope, shared by the builder and the detail page. Everything lives under
// ['envelopes'] so invalidating that prefix also refreshes the dashboard list.
export const envelopeKey = (id: string) => ['envelopes', 'detail', id] as const
export const auditKey = (id: string) => ['envelopes', 'audit', id] as const
export const retentionKey = (id: string) => ['envelopes', 'retention', id] as const
export const holdsKey = (id: string) => ['envelopes', 'holds', id] as const
export const remindersKey = (id: string) => ['envelopes', 'reminders', id] as const

export const useEnvelope = (id: string) => useQuery({ queryKey: envelopeKey(id), queryFn: () => getEnvelope(id), staleTime: 5_000 })
export const useAuditTrail = (id: string, enabled = true) =>
  useQuery({ queryKey: auditKey(id), queryFn: () => getAuditTrail(id), enabled, staleTime: 5_000 })
export const useRetention = (id: string, enabled = true) =>
  useQuery({ queryKey: retentionKey(id), queryFn: () => getEnvelopeRetention(id), enabled, staleTime: 30_000 })
/** Hold history (ee route; 404 on Community builds, so no retries). */
export const useLegalHolds = (id: string, enabled = true) =>
  useQuery({ queryKey: holdsKey(id), queryFn: () => getLegalHolds(id), enabled, staleTime: 30_000, retry: false })
export const useReminderSchedule = (id: string, enabled = true) =>
  useQuery({ queryKey: remindersKey(id), queryFn: () => getReminderSchedule(id), enabled, staleTime: 30_000 })
/** Signers asked for a texted code (ee; 404 on Community reads as unavailable with no items). Key shared with the composer. */
export const useSmsVerification = (id: string, enabled = true) =>
  useQuery({ queryKey: smsKey(id), queryFn: () => getSmsVerification(id), enabled, staleTime: 30_000, retry: false })
