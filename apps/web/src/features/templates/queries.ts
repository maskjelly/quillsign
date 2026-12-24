import { useQuery } from '@tanstack/react-query'
import { getTemplate, listTemplates } from './api'

export const templatesKey = ['templates'] as const
export const templateKey = (id: string) => ['templates', id] as const

export const useTemplates = () => useQuery({ queryKey: templatesKey, queryFn: listTemplates, select: (d) => d.items })
// gcTime 0: the editor seeds its draft from this, so it must never start from a stale cached copy.
export const useTemplate = (id: string) => useQuery({ queryKey: templateKey(id), queryFn: () => getTemplate(id), enabled: !!id, gcTime: 0 })
