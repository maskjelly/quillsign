import type { SignerView, SubmitSigningResponse } from '@quillsign/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { PdfPage } from '../../components/pdf/PdfPage'
import { isApiClientError } from '../../lib/api'
import { Spinner } from '../../ui'
import { brandStyle } from './branding'
import { CardLayout } from './components/CardLayout'
import { DeclineDialog } from './dialogs/DeclineDialog'
import { DisclosureDialog } from './dialogs/DisclosureDialog'
import { HelpDialog } from './dialogs/HelpDialog'
import { PaperCopyDialog } from './dialogs/PaperCopyDialog'
import { DoneScreen } from './screens/DoneScreen'
import { EdgeState, type EdgeKind } from './screens/EdgeState'
import { signerApiFor, type SignerApi } from './signerApi'
import './signing.css'
import { AccessCodeStep } from './steps/AccessCodeStep'
import { ConsentStep } from './steps/ConsentStep'
import { PHONE_QUERY, useMediaQuery } from './useMediaQuery'
import { SigningWorkspace } from './workspace/SigningWorkspace'
import { useSignerPdfs } from './workspace/usePdfs'

type DialogKind = 'disclosure' | 'help' | 'paper' | 'decline' | null

const viewKey = (token: string) => ['signer', token] as const

/**
 * /sign/:token — the recipient's signing experience (tasks #14, #15, #28; DESIGN.md §5.8). No app shell and no
 * account: access code → consent → guided signing → done, plus decline and every edge state.
 */
export default function SignerPage() {
  const { token = '' } = useParams()
  const client = useQueryClient()
  const [api, setApi] = useState<SignerApi | null>(null)
  const [outcome, setOutcome] = useState<'signed' | 'declined' | null>(null)
  const [locked, setLocked] = useState(false)
  const [dialog, setDialog] = useState<DialogKind>(null)

  useEffect(() => {
    let live = true
    void signerApiFor(token).then((a) => live && setApi(a))
    return () => {
      live = false
    }
  }, [token])

  const query = useQuery({
    queryKey: viewKey(token),
    queryFn: () => api!.view(),
    enabled: !!api,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: (n, err) => !isApiClientError(err) && n < 2,
  })
  const view = query.data
  const setView = (v: SignerView) => client.setQueryData(viewKey(token), v)

  useEffect(() => {
    document.title = view ? `${view.envelope.title} · Review and sign` : 'Review and sign'
    return () => {
      document.title = 'Quillsign'
    }
  }, [view])

  if (!api || query.isPending) {
    return (
      <div className="qs-sg">
        <div className="qs-sg-loading" role="status">
          <Spinner size={18} /> Opening your document…
        </div>
      </div>
    )
  }

  if (query.isError || !view) {
    const err = query.error
    const kind: EdgeKind =
      isApiClientError(err, 'token_invalid') || isApiClientError(err, 'not_found') ? 'invalid'
      : isApiClientError(err, 'token_expired') || isApiClientError(err, 'envelope_closed') ? 'link_expired'
      : 'load_error'
    return (
      <div className="qs-sg">
        <CardLayout branding={null} senderName="">
          <EdgeState kind={kind} onRetry={() => void query.refetch()} />
        </CardLayout>
      </div>
    )
  }

  const onDecline = async (reason: string) => {
    const next = await api.decline({ reason }) // throws: ConfirmDialog shows the error
    setDialog(null)
    setOutcome('declined')
    setView(next)
    window.scrollTo({ top: 0 })
  }

  const onSubmitted = (res: SubmitSigningResponse) => {
    setView(res.view)
    setOutcome('signed')
    window.scrollTo({ top: 0 })
  }

  const openDisclosure = () => setDialog('disclosure')
  const openHelp = () => setDialog('help')

  let content
  const card = (node: React.ReactNode, backdrop?: React.ReactNode) => (
    <CardLayout branding={view.branding} senderName={view.sender.name} onDisclosure={openDisclosure} onHelp={openHelp} backdrop={backdrop}>
      {node}
    </CardLayout>
  )

  if (outcome === 'declined' || view.state === 'declined') content = card(<EdgeState kind="declined_by_me" view={view} />)
  else if (outcome === 'signed' || view.state === 'signed' || view.state === 'envelope_completed')
    content = card(<DoneScreen view={view} api={api} justSigned={outcome === 'signed'} />)
  else if (locked) content = card(<EdgeState kind="locked" view={view} />)
  else if (view.state === 'not_your_turn') content = card(<EdgeState kind="not_your_turn" view={view} />)
  else if (view.state === 'envelope_voided') content = card(<EdgeState kind="voided" view={view} />)
  else if (view.state === 'envelope_expired') content = card(<EdgeState kind="expired" view={view} />)
  else if (view.state === 'envelope_declined')
    content = card(<EdgeState kind={view.recipient.status === 'declined' ? 'declined_by_me' : 'declined_by_other'} view={view} />)
  else if (view.state === 'access_code_required')
    content = card(
      <AccessCodeStep
        view={view}
        onSubmit={async (code) => {
          const next = await api.accessCode({ code })
          setView(next)
          return next
        }}
        onLocked={() => setLocked(true)}
      />,
    )
  else if (view.state === 'consent_required')
    content = card(
      <ConsentStep
        view={view}
        onConsent={async (disclosureVersion) => setView(await api.consent({ agreed: true, disclosureVersion }))}
        onDecline={() => setDialog('decline')}
        onPaperCopy={() => setDialog('paper')}
        onReadFull={openDisclosure}
      />,
      <ConsentBackdrop view={view} api={api} token={token} />,
    )
  else
    content = (
      <SigningWorkspace
        view={view}
        api={api}
        token={token}
        onSubmitted={onSubmitted}
        onDecline={() => setDialog('decline')}
        onDisclosure={openDisclosure}
        onHelp={openHelp}
      />
    )

  return (
    <div className="qs-sg" style={brandStyle(view.branding)}>
      {content}
      <DisclosureDialog open={dialog === 'disclosure'} disclosure={view.disclosure} sender={view.sender} onClose={() => setDialog(null)} />
      <HelpDialog open={dialog === 'help'} sender={view.sender} onClose={() => setDialog(null)} />
      <PaperCopyDialog open={dialog === 'paper'} sender={view.sender} title={view.envelope.title} onClose={() => setDialog(null)} />
      <DeclineDialog open={dialog === 'decline'} senderName={view.sender.name} onCancel={() => setDialog(null)} onDecline={onDecline} />
    </div>
  )
}

/**
 * Desktop only: the first page, blurred, behind the consent card, to set context without exposing fields before
 * consent (DESIGN.md §5.8.2). Also warms the PDF cache for the signing screen.
 */
function ConsentBackdrop({ view, api, token }: { view: SignerView; api: SignerApi; token: string }) {
  const phone = useMediaQuery(PHONE_QUERY)
  const first = view.documents.slice(0, 1)
  const [doc] = useSignerPdfs(api, token, first)
  const page = first[0]?.pages[0]
  if (phone || !doc?.pdf || !page) return null
  const scale = Math.min(880, window.innerWidth - 120) / page.width
  return (
    <div className="qs-sg-consent-backdrop" aria-hidden>
      <PdfPage pdf={doc.pdf} index={0} size={page} scale={scale} eager />
    </div>
  )
}
