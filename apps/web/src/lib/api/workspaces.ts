import type { AuthSession, CreateWorkspaceRequest, WorkspaceSummary } from '@quillsign/core'
import { api, seg } from './client'

// docs/ARCHITECTURE.md §10.3
export const listWorkspaces = () => api.get<{ items: WorkspaceSummary[] }>('/workspaces')
export const activateWorkspace = (id: string) => api.post<AuthSession>(`/workspaces/${seg(id)}/activate`, {})
export const createWorkspace = (body: CreateWorkspaceRequest) => api.post<WorkspaceSummary>('/workspaces', body)
