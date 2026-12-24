import type { OrgAuditEvent } from '@quillsign/core'
import { CircleCheck, CircleX, Filter, KeyRound } from 'lucide-react'
import { Button, CodeBlock, formatDateTime, formatDateTimeUtc, HashText, KeyValueList } from '../community'
import { Drawer } from '../Drawer'
import { Tag } from '../shared'
import { eventLabel } from './labels'

/** Full event: key facts, chain fields and the raw JSON as exported. */
export function EventDrawer({ event, onClose, onFilterActor }: { event: OrgAuditEvent | null; onClose: () => void; onFilterActor: (e: OrgAuditEvent) => void }) {
  return (
    <Drawer open={!!event} onClose={onClose} title={event ? eventLabel(event.type) : ''} meta={event ? formatDateTime(event.occurredAt) : undefined}>
      {event && <EventDetails event={event} onFilterActor={onFilterActor} />}
    </Drawer>
  )
}

function EventDetails({ event: e, onFilterActor }: { event: OrgAuditEvent; onFilterActor: (e: OrgAuditEvent) => void }) {
  const actorId = e.actor.userId ?? e.actor.apiKeyId
  return (
    <div className="qse-event">
      <div className="qse-event__summary">
        <OutcomeTag outcome={e.outcome} />
        <code className="qse-event__type">{e.type}</code>
      </div>
      <KeyValueList
        items={[
          {
            label: 'Actor',
            value: (
              <span className="qse-event__actor">
                <span>{e.actor.label}</span>
                {e.actor.type === 'api_key' && <Tag icon={<KeyRound size={12} aria-hidden />}>API key</Tag>}
                {e.actor.type === 'system' && <Tag>System</Tag>}
                {actorId && <HashText value={actorId} what="actor id" head={8} tail={4} />}
              </span>
            ),
          },
          {
            label: 'Target',
            value: e.target ? (
              <span className="qse-event__actor">
                <span>{e.target.label ?? e.target.type}</span>
                <HashText value={e.target.id} what="target id" head={8} tail={4} />
              </span>
            ) : (
              '—'
            ),
          },
          { label: 'Time (UTC)', value: <span className="qse-tabular">{formatDateTimeUtc(e.occurredAt)}</span> },
          { label: 'IP address', value: e.ip ? <code className="qse-mono">{e.ip}</code> : '—' },
          { label: 'User agent', value: e.userAgent ? <span className="qse-event__ua">{e.userAgent}</span> : '—' },
          { label: 'Event ID', value: <HashText value={e.id} what="event id" head={10} tail={4} /> },
          { label: 'Sequence', value: <span className="qse-tabular">#{e.seq}</span> },
          { label: 'Hash', value: <HashText value={e.hash} what="hash" head={10} tail={8} /> },
          { label: 'Previous hash', value: <HashText value={e.prevHash} what="previous hash" head={10} tail={8} /> },
        ]}
      />
      {actorId && (
        <Button size="sm" variant="secondary" leadingIcon={<Filter size={14} aria-hidden />} onClick={() => onFilterActor(e)}>
          Show only events by this actor
        </Button>
      )}
      <div className="qse-event__raw">
        <CodeBlock title="Raw event" language="json" code={JSON.stringify(e, null, 2)} tone="inverse" wrap maxHeight={420} />
      </div>
    </div>
  )
}

/** Failure is a danger tag; success is quiet in lists (`quiet`) so failures stand out. */
export function OutcomeTag({ outcome, quiet }: { outcome: OrgAuditEvent['outcome']; quiet?: boolean }) {
  if (quiet && outcome === 'success')
    return (
      <span className="qse-outcome-ok">
        <CircleCheck size={14} aria-hidden />
        Succeeded
      </span>
    )
  return outcome === 'failure' ? (
    <Tag tone="danger" icon={<CircleX size={12} aria-hidden />}>
      Failed
    </Tag>
  ) : (
    <Tag tone="success" icon={<CircleCheck size={12} aria-hidden />}>
      Succeeded
    </Tag>
  )
}
