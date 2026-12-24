import type { ErrorCode, FeatureKey } from '@quillsign/core'
import type { z } from 'zod'

// One documented REST operation (docs/API.md, served at /api/openapi.json and /api/docs).
// Every route the server mounts needs an OperationSpec, in a community fragment (modules/openapi/paths/*.ts)
// or in the fragment of the plugin that mounts it (QuillsignPlugin.openapi). openapi.test.ts enforces it.

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

/**
 * Who may call it.
 * - public: no credentials.
 * - user: API key (Authorization: Bearer qs_…) or browser session cookie (+ X-CSRF-Token on mutations).
 * - session: browser session only; API keys get 403 (interactive-only endpoints such as key management).
 * - token: a token from an emailed link or an embedded-signing session is the credential (path segment).
 * - admin: instance administrator.
 * - provider: called by a third party (payment provider, identity provider), verified by signature or state.
 */
export type AuthKind = 'public' | 'user' | 'session' | 'token' | 'admin' | 'provider'

/** Tags in the order the docs show them (document.ts TAGS); other strings are appended at the end. */
export type TagName =
  | 'Envelopes' | 'Documents' | 'Recipients' | 'Fields' | 'Sending' | 'Downloads' | 'Audit' | 'Verification'
  | 'Templates' | 'Reminders' | 'Webhooks' | 'Retention' | 'Signing' | 'Entitlements' | 'API keys' | 'Workspaces'
  | 'Account' | 'Bulk send' | 'Embedded signing' | 'SMS verification' | 'Teams' | 'Single sign-on'
  | 'Organization audit log' | 'Analytics' | 'Branding' | 'Billing' | 'Administration' | 'Meta'

/** Response body. `json` names a component schema of this fragment or of the community components. */
export type SuccessBody =
  | { json: string; description: string }
  | { jsonInline: Record<string, unknown>; description: string }
  | { pdf: string }          // application/pdf download; the string describes it
  | { image: string }        // image/png or image/jpeg
  | { file: { contentType: string; description: string } } // other downloads (CSV, NDJSON…)
  | { redirect: string }     // 302 to another page
  | { empty: string }        // no body (204) or an empty object

export interface ParamSpec { description: string; example?: string }

export interface OperationSpec {
  method: HttpMethod
  /** Hono path as mounted, e.g. '/api/envelopes/:id' (converted to {id} in the spec). */
  path: string
  tag: TagName
  summary: string
  description?: string
  auth: AuthKind
  /** Plan feature that gates the call (402 feature_locked without it). */
  feature?: FeatureKey
  /** Served only by the commercial plugin (ee/). Set automatically for plugin fragments. */
  edition?: 'ee'
  /** Mounted only in cloud mode (or only when an optional provider is configured). */
  cloudOnly?: boolean
  /** Path parameter descriptions; defaults come from document.ts PARAMS. */
  params?: Record<string, ParamSpec>
  /** Component name of a zod object schema whose properties are the query parameters. */
  query?: string
  /** 'none' = no body needed; 'emptyJson' = the server requires `{}` as application/json. */
  body?: { json: string } | { multipart: { field: string; accept: string[]; description: string } } | 'none' | 'emptyJson'
  /** Success responses by status. */
  responses: Partial<Record<200 | 201 | 202 | 204 | 302, SuccessBody>>
  /** Operation-specific error codes; auth/validation/not-found errors are added automatically. */
  errors?: ErrorCode[]
  /** Not part of the public documentation (still counts as covered by the contract test); give the reason. */
  hidden?: string
}

/**
 * A slice of the API description: operations plus the zod schemas they name. Request schemas are rendered
 * with zod's input types (what clients send), response schemas with output types. Component names are global:
 * a fragment may reference community components (components/*.ts) by name, and must not redefine them.
 */
export interface ApiFragment {
  operations: OperationSpec[]
  requestSchemas?: Record<string, z.ZodType>
  responseSchemas?: Record<string, z.ZodType>
}
