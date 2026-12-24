import type { Envelope } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { editTemplatePath } from '../../app/routes'
import { entitlementsKey } from '../../lib/session'
import { useToast } from '../../ui'
import { createTemplate } from './api'
import { templatesKey } from './queries'
import { TemplateTitleDialog } from './TemplateTitleDialog'

/**
 * "Save as template" for an envelope (detail page menu): copies its documents, recipients (as roles
 * "Signer 1", "CC 1"…) and fields into a new personal template. People's names and emails are not kept.
 */
export function SaveAsTemplateDialog({ envelope, open, onClose }: { envelope: Pick<Envelope, 'id' | 'title'>; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  return (
    <TemplateTitleDialog
      open={open}
      heading="Save as template"
      description="Keeps the documents, fields and signing order. Each recipient becomes a role you fill in when you use the template."
      initialTitle={envelope.title}
      confirmLabel="Save template"
      onClose={onClose}
      onSubmit={async (title) => {
        const tpl = await createTemplate({ title, fromEnvelopeId: envelope.id })
        void queryClient.invalidateQueries({ queryKey: templatesKey })
        void queryClient.invalidateQueries({ queryKey: entitlementsKey })
        onClose()
        toast({ message: `Saved “${tpl.title}” as a template`, tone: 'success', action: { label: 'Edit template', onClick: () => navigate(editTemplatePath(tpl.id)) } })
      }}
    />
  )
}
