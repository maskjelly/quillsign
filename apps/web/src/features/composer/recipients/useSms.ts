import type { SmsRecipientSetting, SmsVerificationList } from '@quillsign/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { deleteSmsVerification, getSmsVerification, putSmsVerification, smsKey } from '../api'

// Per-signer text-message codes (task #127, decision commercial:sms-verification). The list tells
// whether the server can send texts at all (available) and which recipients have a number on file.

export interface SmsController {
  /** false while loading, without ee, or when the server has no SMS provider: the option is hidden. */
  available: boolean
  settingFor: (recipientId: string | undefined) => SmsRecipientSetting | null
  save: (recipientId: string, phone: string) => Promise<SmsRecipientSetting>
  remove: (recipientId: string) => Promise<void>
}

export function useSms(envelopeId: string): SmsController {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: smsKey(envelopeId), queryFn: () => getSmsVerification(envelopeId), staleTime: 30_000, retry: false })
  const write = useCallback(
    (fn: (list: SmsVerificationList) => SmsVerificationList) =>
      queryClient.setQueryData<SmsVerificationList>(smsKey(envelopeId), (old) => fn(old ?? { available: true, items: [] })),
    [queryClient, envelopeId],
  )
  const save = useCallback(
    async (recipientId: string, phone: string) => {
      const setting = await putSmsVerification(envelopeId, recipientId, { phone })
      write((l) => ({ ...l, items: [...l.items.filter((i) => i.recipientId !== recipientId), setting] }))
      return setting
    },
    [envelopeId, write],
  )
  const remove = useCallback(
    async (recipientId: string) => {
      await deleteSmsVerification(envelopeId, recipientId)
      write((l) => ({ ...l, items: l.items.filter((i) => i.recipientId !== recipientId) }))
    },
    [envelopeId, write],
  )
  const items = query.data?.items
  const settingFor = useCallback((id: string | undefined) => (id && items?.find((i) => i.recipientId === id)) || null, [items])
  return { available: !!query.data?.available, settingFor, save, remove }
}
