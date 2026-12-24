import type { SignerView } from '@quillsign/core'
import { Ban, CircleX, Clock, Hourglass, Link2Off, Lock, MessageSquareOff, WifiOff } from 'lucide-react'
import { Button } from '../../../ui'
import { StateMessage } from '../components/StateMessage'
import { firstName } from '../model'

export type EdgeKind =
  | 'not_your_turn' | 'voided' | 'expired' | 'declined_by_other' | 'declined_by_me' | 'invalid' | 'link_expired' | 'locked'
  | 'sms_locked' | 'verification_unavailable' | 'load_error'

interface Props {
  kind: EdgeKind
  view?: SignerView
  onRetry?: () => void
}

const I = { size: 24, strokeWidth: 1.75 }

/** Signer edge states, one shared layout (DESIGN.md §5.8.8). Never reveals whether an envelope exists. */
export function EdgeState({ kind, view, onRetry }: Props) {
  const sender = view ? view.sender.name : 'the sender'
  const senderFirst = view ? firstName(view.sender.name) : 'the sender'
  switch (kind) {
    case 'not_your_turn':
      return (
        <StateMessage icon={<Hourglass {...I} />} title="It isn't your turn yet">
          <p>Someone else needs to sign <em>{view?.envelope.title}</em> before you. We'll email you as soon as it's your turn.</p>
        </StateMessage>
      )
    case 'voided':
      return (
        <StateMessage icon={<Ban {...I} />} title={`${sender} cancelled this document`}>
          <p>There's nothing for you to do. If you think this is a mistake, contact {senderFirst}{view ? <> at <a className="qs-sg-link" href={`mailto:${view.sender.email}`}>{view.sender.email}</a></> : null}.</p>
        </StateMessage>
      )
    case 'expired':
      return (
        <StateMessage icon={<Clock {...I} />} tone="warning" title="This signing link has expired">
          <p>Ask {sender} to send it again.</p>
        </StateMessage>
      )
    case 'link_expired':
      return (
        <StateMessage icon={<Clock {...I} />} tone="warning" title="This signing link has expired">
          <p>Ask the sender to send it again.</p>
        </StateMessage>
      )
    case 'declined_by_other':
      return (
        <StateMessage icon={<CircleX {...I} />} title="This document was declined">
          <p>Another signer declined, so it's no longer available to sign.</p>
        </StateMessage>
      )
    case 'declined_by_me':
      return (
        <StateMessage icon={<CircleX {...I} />} title="You declined this document">
          <p>{view ? <>We've let {senderFirst} know.</> : <>We've let the sender know.</>}</p>
        </StateMessage>
      )
    case 'locked':
      return (
        <StateMessage icon={<Lock {...I} />} title="This link is locked">
          <p>It was locked after too many wrong access codes. Ask {sender} to resend it.</p>
        </StateMessage>
      )
    case 'sms_locked':
      return (
        <StateMessage icon={<MessageSquareOff {...I} />} title="Too many wrong codes">
          <p>For your security, this link is locked. Ask {sender} to send the document again.</p>
        </StateMessage>
      )
    case 'verification_unavailable':
      return (
        <StateMessage icon={<MessageSquareOff {...I} />} title="Verification isn't available">
          <p>This document needs a text-message code, which isn't available right now. Contact the sender.</p>
        </StateMessage>
      )
    case 'load_error':
      return (
        <StateMessage
          icon={<WifiOff {...I} />}
          title="We couldn't open this document"
          actions={onRetry && <Button variant="primary" size="lg" onClick={onRetry}>Try again</Button>}
        >
          <p>Check your connection and try again.</p>
        </StateMessage>
      )
    case 'invalid':
    default:
      return (
        <StateMessage icon={<Link2Off {...I} />} title="This link isn't valid">
          <p>Check you opened the latest email about this document.</p>
        </StateMessage>
      )
  }
}
