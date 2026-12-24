import type { SignerView, SubmitSigningResponse } from '@quillsign/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { PdfPage } from '../../components/pdf/PdfPage'
import { isApiClientError } from '../../lib/api'
import { Skeleton } from '../../ui'
import { brandStyle } from './branding'
import { CardLayout } from './components/CardLayout'
import { DeclineDialog } from './dialogs/DeclineDialog'
import { DisclosureDialog } from './dialogs/DisclosureDialog'
import { EmbeddedContext, errorExtra, useEmbeddedHost } from './embedded'
import { HelpDialog } from './dialogs/HelpDialog'
import { PaperCopyDialog } from './dialogs/PaperCopyDialog'
import { DoneScreen } from './screens/DoneScreen'
import { EdgeState, type EdgeKind } from './screens/EdgeState'
import { signerApiFor, type SignerApi } from './signerApi'
import './signing.css'
import { AccessCodeStep } from './steps/AccessCodeStep'
import { ConsentStep } from './steps/ConsentStep'
import { SmsStep } from './steps/SmsStep'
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
  const [smsLocked, setSmsLocked] = useState(false)
  const [smsUnavailable, setSmsUnavailable] = useState(false)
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

  // Embedded sessions (ee, docs/EMBEDDING.md §6): events to the host page. 'ready' for every screen but the document
  // workspace is posted as soon as it shows; the workspace posts it once its documents are loaded.
  const host = useEmbeddedHost(view)
  const showsWorkspace = !!view && !outcome && !locked && view.state === 'ready'
  useEffect(() => {
    if (view && !showsWorkspace) host.post('ready')
  }, [view, showsWorkspace, host])
  const onWorkspaceReady = useCallback(() => host.post('ready'), [host])
  const onWorkspaceError = useCallback((err: unknown) => host.post('error', errorExtra(err)), [host])
  /** Run a signer action; an API failure is also reported to an embedding host, then rethrown for the UI. */
  const reporting = async <T,>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action()
    } catch (err) {
      host.post('error', errorExtra(err))
      throw err
    }
  }

  useEffect(() => {
    document.title = view ? `${view.envelope.title} · Review and sign` : 'Review and sign'
    return () => {
      document.title = 'Quillsign'
    }
  }, [view])

  if (!api || query.isPending) {
    return (
      <div className="qs-sg">
        <LoadingCard />
      </div>
    )
  }

  if (query.isError || !view) {
    const err = query.error
    const kind: EdgeKind =
      isApiClientError(err, 'token_invalid') || isApiClientError(err, 'not_found') ? 'invalid'
      : isApiClientError(err, 'token_expired') || isApiClientError(err, 'envelope_closed') ? 'link_expired'
      : isApiClientError(err, 'verification_unavailable') ? 'verification_unavailable'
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
    const next = await reporting(() => api.decline({ reason })) // throws: ConfirmDialog shows the error
    setDialog(null)
    setOutcome('declined')
    host.post('declined')
    setView(next)
    window.scrollTo({ top: 0 })
  }

  const onSubmitted = (res: SubmitSigningResponse) => {
    setView(res.view)
    setOutcome('signed')
    host.post('signed', { envelopeStatus: res.envelopeStatus })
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
  else if (smsUnavailable || (view.state === 'verification_required' && view.verification?.unavailable))
    content = card(<EdgeState kind="verification_unavailable" view={view} />)
  else if (view.state === 'verification_required' && view.verification && !smsLocked && !view.verification.locked)
    content = card(
      <SmsStep
        view={view}
        verification={view.verification}
        api={api}
        onVerified={(next) => setView(next)}
        onLocked={() => setSmsLocked(true)}
        onUnavailable={() => setSmsUnavailable(true)}
      />,
    )
  else if (view.state === 'verification_required') content = card(<EdgeState kind="sms_locked" view={view} />)
  else if (view.state === 'consent_required')
    content = card(
      <ConsentStep
        view={view}
        onConsent={async (disclosureVersion) => setView(await reporting(() => api.consent({ agreed: true, disclosureVersion })))}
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
        onReady={onWorkspaceReady}
        onError={onWorkspaceError}
      />
    )

  return (
    <EmbeddedContext.Provider value={host.active}>
    <div className={host.active ? 'qs-sg is-embedded' : 'qs-sg'} style={brandStyle(view.branding)}>
      {content}
      <DisclosureDialog open={dialog === 'disclosure'} disclosure={view.disclosure} sender={view.sender} onClose={() => setDialog(null)} />
      <HelpDialog open={dialog === 'help'} sender={view.sender} onClose={() => setDialog(null)} />
      <PaperCopyDialog open={dialog === 'paper'} sender={view.sender} title={view.envelope.title} onClose={() => setDialog(null)} />
      <DeclineDialog open={dialog === 'decline'} senderName={view.sender.name} onCancel={() => setDialog(null)} onDecline={onDecline} />
    </div>
    </EmbeddedContext.Provider>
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

/** Skeleton of the signer card while the view loads (no spinner where a skeleton fits, DESIGN.md §1.4.14). */
function LoadingCard() {
  return (
    <div className="qs-sg-cardlayout">
      <header className="qs-sg-topbar" />
      <main className="qs-sg-cardmain">
        <div className="qs-sg-cardcol">
          <div className="qs-sg-card qs-sg-card-skeleton" role="status">
            <span className="qs-sg-sr-only">Opening your document…</span>
            <div className="qs-sg-intro-from">
              <Skeleton width={32} height={32} radius={16} />
              <Skeleton width="55%" height={14} />
            </div>
            <Skeleton width="80%" height={28} radius={6} className="qs-sg-skel-title" />
            <Skeleton width="100%" height={64} radius={6} className="qs-sg-skel-block" />
            <Skeleton width="100%" height={44} radius={6} className="qs-sg-skel-action" />
          </div>
        </div>
      </main>
    </div>
  )
}
