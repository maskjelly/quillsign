import type { OperationSpec } from '../types'

// Browser-session endpoints (sign up, log in, profile) and workspaces. Integrations normally only need
// GET /api/workspaces; the rest power the web app and are documented for completeness.

export const accountOperations: OperationSpec[] = [
  {
    method: 'post', path: '/api/auth/signup', tag: 'Account', auth: 'public',
    summary: 'Create an account',
    description: 'Creates the user and a personal workspace, starts a browser session (sets the qs_session cookie) and emails a verification link.',
    body: { json: 'SignupRequest' },
    responses: { 201: { json: 'AuthSession', description: 'Signed up and logged in.' } },
    errors: ['email_taken', 'rate_limited'],
  },
  {
    method: 'post', path: '/api/auth/login', tag: 'Account', auth: 'public',
    summary: 'Log in',
    body: { json: 'LoginRequest' },
    responses: { 200: { json: 'AuthSession', description: 'Logged in; sets the qs_session cookie.' } },
    errors: ['unauthenticated', 'rate_limited'],
  },
  {
    method: 'post', path: '/api/auth/logout', tag: 'Account', auth: 'session',
    summary: 'Log out',
    body: 'none',
    responses: { 204: { empty: 'Session ended; cookie cleared.' } },
  },
  {
    method: 'get', path: '/api/auth/me', tag: 'Account', auth: 'user',
    summary: 'Current session',
    description: 'The caller, their workspaces and the active workspace. With an API key, the key owner and the key\'s workspace.',
    responses: { 200: { json: 'AuthSession', description: 'The current session.' } },
  },
  {
    method: 'patch', path: '/api/auth/me', tag: 'Account', auth: 'session',
    summary: 'Update profile',
    body: { json: 'UpdateMeRequest' },
    responses: { 200: { json: 'AuthSession', description: 'Updated session.' } },
  },
  {
    method: 'post', path: '/api/auth/password', tag: 'Account', auth: 'session',
    summary: 'Change password',
    description: 'Requires the current password. Other sessions are revoked.',
    body: { json: 'ChangePasswordRequest' },
    responses: { 204: { empty: 'Password changed.' } },
  },
  {
    method: 'post', path: '/api/auth/password-reset/request', tag: 'Account', auth: 'public',
    summary: 'Request a password reset email',
    description: 'Always answers 202 so the response never reveals whether an account exists.',
    body: { json: 'PasswordResetRequest' },
    responses: { 202: { empty: 'If the account exists, a reset link was emailed.' } },
    errors: ['rate_limited'],
  },
  {
    method: 'post', path: '/api/auth/password-reset/confirm', tag: 'Account', auth: 'public',
    summary: 'Set a new password from a reset link',
    body: { json: 'PasswordResetConfirm' },
    responses: { 200: { json: 'AuthSession', description: 'Password set and logged in; other sessions revoked.' } },
    errors: ['token_invalid', 'token_expired', 'rate_limited'],
  },
  {
    method: 'post', path: '/api/auth/verify-email', tag: 'Account', auth: 'public',
    summary: 'Confirm an email address',
    body: { json: 'VerifyEmailRequest' },
    responses: { 200: { jsonInline: { type: 'object', properties: { verified: { const: true } }, required: ['verified'] }, description: 'Email verified.' } },
    errors: ['token_invalid', 'token_expired'],
  },
  {
    method: 'post', path: '/api/auth/verify-email/resend', tag: 'Account', auth: 'session',
    summary: 'Resend the verification email',
    body: 'emptyJson',
    responses: { 202: { empty: 'Sent (or already verified).' } },
    errors: ['rate_limited'],
  },
  {
    method: 'post', path: '/api/auth/admin-bootstrap', tag: 'Account', auth: 'session',
    summary: 'Claim instance administration (self-host setup)',
    hidden: 'One-time operator setup step using the server setup token; not part of the integration API.',
    responses: { 200: { json: 'AuthSession', description: 'The caller is now an instance administrator.' } },
  },
  {
    method: 'get', path: '/api/workspaces', tag: 'Workspaces', auth: 'user',
    summary: 'List workspaces',
    responses: { 200: { json: 'WorkspaceList', description: 'Workspaces the caller belongs to.' } },
  },
  {
    method: 'post', path: '/api/workspaces', tag: 'Workspaces', auth: 'session', feature: 'teams',
    summary: 'Create a team workspace',
    description: 'Cloud: allowed on any plan; the new workspace starts on its own Free plan, and inviting members needs Team on that workspace (402 feature_locked from the teams API). Self-host: needs the `teams` entitlement of the license (402 feature_locked).',
    body: { json: 'CreateWorkspaceRequest' },
    responses: { 201: { json: 'WorkspaceSummary', description: 'The new workspace; the caller is its owner.' } },
  },
  {
    method: 'post', path: '/api/workspaces/:id/activate', tag: 'Workspaces', auth: 'session',
    summary: 'Switch the active workspace',
    description: 'Envelopes are listed and created in the active workspace of the session.',
    params: { id: { description: 'Workspace id.' } },
    body: 'emptyJson',
    responses: { 200: { json: 'AuthSession', description: 'Session with the new active workspace.' } },
  },
]
