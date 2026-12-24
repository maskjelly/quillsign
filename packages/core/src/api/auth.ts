import type { Id, IsoDateTime, WorkspaceRole } from './common'

// ---- auth / workspaces (docs/ARCHITECTURE.md §10.2, §10.3, §11) ----
export interface User { id: Id; email: string; name: string; emailVerified: boolean; isInstanceAdmin: boolean; createdAt: IsoDateTime }
export interface WorkspaceSummary { id: Id; name: string; kind: 'personal' | 'team'; role: WorkspaceRole }
export interface AuthSession { user: User; workspaces: WorkspaceSummary[]; activeWorkspaceId: Id; csrfToken: string }
export interface SignupRequest { name: string; email: string; password: string }
export interface LoginRequest { email: string; password: string }
export interface PasswordResetRequest { email: string }
export interface PasswordResetConfirm { token: string; password: string }
export interface VerifyEmailRequest { token: string }
export interface UpdateMeRequest { name?: string }
export interface ChangePasswordRequest { currentPassword: string; newPassword: string }
export interface CreateWorkspaceRequest { name: string }
export interface UserRef { id: Id; name: string; email: string }
