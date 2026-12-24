import type {
  AuthSession, ChangePasswordRequest, LoginRequest, PasswordResetConfirm, PasswordResetRequest, SignupRequest,
  UpdateMeRequest, VerifyEmailRequest,
} from '@quillsign/core'
import { api } from './client'

// docs/ARCHITECTURE.md §10.2
export const signup = (body: SignupRequest) => api.post<AuthSession>('/auth/signup', body)
export const login = (body: LoginRequest) => api.post<AuthSession>('/auth/login', body)
export const logout = () => api.post<void>('/auth/logout', {})
export const getMe = () => api.get<AuthSession>('/auth/me')
export const updateMe = (body: UpdateMeRequest) => api.patch<AuthSession>('/auth/me', body)
export const requestPasswordReset = (body: PasswordResetRequest) => api.post<Record<string, never>>('/auth/password-reset/request', body)
export const confirmPasswordReset = (body: PasswordResetConfirm) => api.post<AuthSession>('/auth/password-reset/confirm', body)
export const verifyEmail = (body: VerifyEmailRequest) => api.post<{ verified: true }>('/auth/verify-email', body)
export const resendVerifyEmail = () => api.post<Record<string, never>>('/auth/verify-email/resend', {})
export const changePassword = (body: ChangePasswordRequest) => api.post<void>('/auth/password', body)
