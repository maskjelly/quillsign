import * as S from '@quillsign/core/api/schemas'
import type { z } from 'zod'

// Request bodies and query strings are documented straight from the zod schemas the server validates with
// (@quillsign/core/api/schemas), so limits and enums in the docs cannot drift from the code.
// Key = component name in #/components/schemas. Nested schemas listed here become $refs.

export const REQUEST_SCHEMAS = {
  // auth / workspaces
  SignupRequest: S.signupRequestSchema,
  LoginRequest: S.loginRequestSchema,
  PasswordResetRequest: S.passwordResetRequestSchema,
  PasswordResetConfirm: S.passwordResetConfirmSchema,
  VerifyEmailRequest: S.verifyEmailRequestSchema,
  UpdateMeRequest: S.updateMeRequestSchema,
  ChangePasswordRequest: S.changePasswordRequestSchema,
  CreateWorkspaceRequest: S.createWorkspaceRequestSchema,
  // envelopes
  ListEnvelopesQuery: S.listEnvelopesQuerySchema,
  CreateEnvelopeRequest: S.createEnvelopeRequestSchema,
  UpdateEnvelopeRequest: S.updateEnvelopeRequestSchema,
  UpdateDocumentRequest: S.updateDocumentRequestSchema,
  RecipientInput: S.recipientInputSchema,
  PutRecipientsRequest: S.putRecipientsRequestSchema,
  FieldInput: S.fieldInputSchema,
  PutFieldsRequest: S.putFieldsRequestSchema,
  SendEnvelopeRequest: S.sendEnvelopeRequestSchema,
  VoidEnvelopeRequest: S.voidEnvelopeRequestSchema,
  CorrectRecipientRequest: S.correctRecipientRequestSchema,
  // signer
  AccessCodeRequest: S.accessCodeRequestSchema,
  ConsentRequest: S.consentRequestSchema,
  AdoptedMark: S.adoptedMarkSchema,
  SubmitSigningRequest: S.submitSigningRequestSchema,
  DeclineRequest: S.declineRequestSchema,
  // audit / verify
  VerifyRequest: S.verifyRequestSchema,
  SealCheckRequest: S.sealCheckRequestSchema,
  // entitlements / keys / branding
  AssignPlanRequest: S.assignPlanRequestSchema,
  CreateApiKeyRequest: S.createApiKeyRequestSchema,
  UpdateBrandingRequest: S.updateBrandingRequestSchema,
  // reminders
  PutReminderSettingsRequest: S.putReminderSettingsRequestSchema,
  // templates
  CreateTemplateRequest: S.createTemplateRequestSchema,
  UpdateTemplateRequest: S.updateTemplateRequestSchema,
  TemplateRoleInput: S.templateRoleInputSchema,
  PutTemplateRolesRequest: S.putTemplateRolesRequestSchema,
  TemplateFieldInput: S.templateFieldInputSchema,
  PutTemplateFieldsRequest: S.putTemplateFieldsRequestSchema,
  TemplateRoleAssignment: S.templateRoleAssignmentSchema,
  CreateEnvelopeFromTemplateRequest: S.createEnvelopeFromTemplateRequestSchema,
} satisfies Record<string, z.ZodType>

export type RequestSchemaName = keyof typeof REQUEST_SCHEMAS
