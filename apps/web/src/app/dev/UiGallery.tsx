import { useEffect, useState, type ReactNode } from 'react'
import type { EnvelopeStatus, RecipientStatus } from '@quillsign/core'
import { Download, FileText, Files, Inbox, Mail, Pencil, Plus, Send, Trash2, UserRound } from 'lucide-react'
import {
  AvatarGroup, Breadcrumb, BusyOverlay, Button, Card, Checkbox, CodeBlock, ConfirmDialog, CopyableId, DetailsList, Dropzone,
  EmptyState, FilterChip, HashText, IconButton, Kbd, KeyValueList, LinkButton, Menu, Modal, Notice, Pagination, PlanBadge,
  ProgressBar, ProgressMeter, Radio, RecipientAvatar, RecipientStatusChip, SearchField, SegmentedControl, Select,
  ShortcutSheet, Skeleton, SkeletonText, Spinner, StatusBadge, Stepper, Switch, Table, Tabs, Textarea, TextField, Timeline,
  useHotkey, useToast,
} from '../../ui'
import { setThemePreference, getThemePreference, type ThemePreference } from '../theme'
import './gallery.css'

// Dev-only gallery of every UI kit variant (tasks #25, #133). Route /dev/ui exists only in `vite dev`.
// ?open=modal|confirm|shortcuts|toasts opens an overlay on load (for screenshots).

const STATUSES: { status: EnvelopeStatus; action?: boolean }[] = [
  { status: 'draft' },
  { status: 'sent', action: true },
  { status: 'sent' },
  { status: 'completed' },
  { status: 'declined' },
  { status: 'expired' },
  { status: 'voided' },
]
const RECIPIENT_STATUSES: RecipientStatus[] = ['pending', 'sent', 'viewed', 'signed', 'declined']
const PEOPLE = ['Dana Okafor', 'Mo Kim', 'Jules Ribeiro', 'Priya Natarajan', 'Tomás Herrera', 'Ana Lund', 'Kofi Mensah', 'Wren Abbott', 'Ilse Brandt']

interface Row { id: string; title: string; to: string; status: EnvelopeStatus; action?: boolean; done: number; total: number; updated: string }
const ROWS: Row[] = [
  { id: 'env_01jh8k2v9m3q', title: 'Lease renewal 2027', to: 'Dana Okafor, Mo Kim', status: 'sent', action: true, done: 0, total: 2, updated: '2h ago' },
  { id: 'env_01jh7c4x2b8n', title: 'NDA – Halcyon Labs', to: 'Jules Ribeiro', status: 'sent', done: 1, total: 2, updated: 'Yesterday' },
  { id: 'env_01jh5r0t6w1k', title: 'Contractor agreement', to: 'Priya Natarajan', status: 'completed', done: 1, total: 1, updated: '3 Jan' },
  { id: 'env_01jh2p8e5d7f', title: 'Equipment loan form', to: 'Kofi Mensah', status: 'declined', done: 0, total: 1, updated: '28 Dec' },
]

const CURL = `# Send an envelope from a template
curl https://quillsign.example/api/envelopes \\
  -H "Authorization: Bearer $QUILLSIGN_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"templateId": "tpl_01jh8k", "signers": [{"name": "Dana Okafor", "email": "dana@example.com"}]}'`

const EVENT = {
  id: 'evt_01jh8m4q7r2s',
  type: 'recipient.signed',
  createdAt: '2027-01-03T14:05:09Z',
  data: { envelopeId: 'env_01jh5r0t6w1k', recipientId: 'rcp_01jh5r1a', ip: '203.0.113.7', sequence: 4, final: true },
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="qs-gallery__section">
      <header className="qs-gallery__section-head">
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      {children}
    </section>
  )
}

function Specimen({ label, children, className }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`qs-gallery__specimen ${className ?? ''}`}>
      {label && <div className="qs-gallery__label">{label}</div>}
      {children}
    </div>
  )
}

export default function UiGallery() {
  const { toast } = useToast()
  const [theme, setTheme] = useState<ThemePreference>(getThemePreference())
  const [seg, setSeg] = useState<'draw' | 'type' | 'upload'>('draw')
  const [period, setPeriod] = useState<'monthly' | 'annual'>('monthly')
  const [tab, setTab] = useState('action')
  const [filterTab, setFilterTab] = useState('all')
  const [on, setOn] = useState(true)
  const [off, setOff] = useState(false)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'sent' | 'completed' | 'declined' | null>('completed')
  const [sender, setSender] = useState<'me' | 'team' | null>(null)
  const [date, setDate] = useState<'7d' | '30d' | null>(null)
  const open = new URLSearchParams(window.location.search).get('open')
  const [modal, setModal] = useState(open === 'modal')
  const [confirm, setConfirm] = useState(open === 'confirm')
  const [shortcuts, setShortcuts] = useState(open === 'shortcuts')
  const [busy, setBusy] = useState(false)

  useHotkey('?', () => setShortcuts(true))
  useEffect(() => {
    if (open !== 'toasts') return
    toast({ message: 'Link copied', tone: 'success' })
    toast({ message: 'Envelope deleted', action: { label: 'Undo', onClick: () => undefined } })
    toast({ message: 'Couldn’t send the reminder. Try again.', tone: 'error' })
  }, [open, toast])
  useEffect(() => {
    if (!busy) return
    const t = window.setTimeout(() => setBusy(false), 1800)
    return () => window.clearTimeout(t)
  }, [busy])

  return (
    <main className="qs-gallery">
      <header className="qs-gallery__head">
        <div>
          <p className="qs-gallery__eyebrow">Design system v2</p>
          <h1>UI kit</h1>
          <p className="qs-gallery__lede">
            Every component in <code>apps/web/src/ui</code>, in every state. Press <Kbd>?</Kbd> for the shortcut sheet.
          </p>
        </div>
        <SegmentedControl
          label="Theme"
          value={theme}
          onChange={(v) => {
            setTheme(v)
            setThemePreference(v)
          }}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'system', label: 'System' },
          ]}
        />
      </header>

      <Section title="Actions" description="Buttons 32 / 36 / 44, one primary per region. Icon buttons carry a tooltip.">
        <Specimen label="Variants">
          <div className="qs-gallery__row">
            <Button variant="primary" leadingIcon={<Send aria-hidden />}>Send envelope</Button>
            <Button>Secondary</Button>
            <Button variant="subtle">Subtle</Button>
            <Button variant="danger">Void envelope</Button>
            <Button variant="danger-subtle" leadingIcon={<Trash2 aria-hidden />}>Delete draft</Button>
            <Button variant="link">Link button</Button>
          </div>
          <div className="qs-gallery__row">
            <Button variant="primary" loading>Sending</Button>
            <Button loading>Saving</Button>
            <Button variant="primary" disabled>Disabled</Button>
            <Button disabled>Disabled</Button>
            <LinkButton to="/dev/ui" variant="secondary" leadingIcon={<Plus aria-hidden />}>LinkButton</LinkButton>
          </div>
        </Specimen>
        <Specimen label="Sizes, icon buttons, menus">
          <div className="qs-gallery__row">
            <Button variant="primary" size="sm">Small 32</Button>
            <Button variant="primary" size="md">Medium 36</Button>
            <Button variant="primary" size="lg">Large 44</Button>
            <span className="qs-gallery__divider" aria-hidden />
            <IconButton label="Download (sm)" size="sm"><Download aria-hidden /></IconButton>
            <IconButton label="Download"><Download aria-hidden /></IconButton>
            <IconButton label="Edit" size="lg"><Pencil aria-hidden /></IconButton>
            <span className="qs-gallery__divider" aria-hidden />
            <Menu
              label="Actions for Lease renewal"
              items={[
                { label: 'View', icon: <FileText /> },
                { label: 'Remind…', icon: <Mail /> },
                { label: 'Download original', icon: <Download /> },
                { label: 'Void…', icon: <Trash2 />, tone: 'danger' },
              ]}
            />
            <Menu label="More actions (touch)" size="lg" items={[{ label: 'Decline to sign' }, { label: 'Download PDF' }]} />
            <Menu label="More actions" trigger={<>More</>} items={[{ label: 'Duplicate' }, { label: 'Save as template' }]} />
            <Spinner label="Loading" />
          </div>
        </Specimen>
      </Section>

      <Section title="Inputs" description="36px controls, input border, soft 3px accent focus halo; errors in text with an icon.">
        <Specimen>
          <div className="qs-gallery__grid">
            <TextField label="Email" type="email" placeholder="dana@example.com" hint="We’ll send the signing link here." />
            <TextField label="Password" type="password" revealable defaultValue="correct horse" labelAside={<a href="#reset" className="qs-gallery__aside">Forgot password?</a>} />
            <TextField label="Full name" error="Enter your name." defaultValue="" />
            <TextField label="Workspace" defaultValue="Halcyon Labs" disabled hint="Only owners can rename the workspace." />
            <Select label="Expires after" options={[{ value: '30', label: '30 days' }, { value: '7', label: '7 days' }, { value: '90', label: '90 days' }]} />
            <TextField label="Your name (signer, 44px)" size="lg" leadingIcon={<UserRound aria-hidden />} placeholder="Type your full name" />
            <Textarea label="Message" placeholder="Add a short note for your signers" hint="Shown in the email, above the button." />
            <SearchField value={q} onValueChange={setQ} placeholder="Search by title or recipient" shortcut />
          </div>
        </Specimen>
        <div className="qs-gallery__cols">
          <Specimen label="Choices">
            <div className="qs-gallery__stack">
              <Checkbox label="Set signing order" description="Signers receive the envelope one after another." defaultChecked />
              <Checkbox label="Send me a copy when it’s complete" />
              <Checkbox label="Disabled option" disabled defaultChecked />
              <div className="qs-gallery__row">
                <Radio name="g" label="Signer" defaultChecked />
                <Radio name="g" label="Gets a copy" />
                <Radio name="g2" label="Disabled" disabled />
              </div>
            </div>
          </Specimen>
          <Specimen label="Switches and segmented controls">
            <div className="qs-gallery__stack">
              <Switch checked={on} onCheckedChange={setOn} label="Remember on this device" description="Saved in this browser only." />
              <Switch checked={off} onCheckedChange={setOff} label="Email me when someone signs" />
              <Switch checked={false} onCheckedChange={() => undefined} label="Require access code" disabled />
              <div className="qs-gallery__row">
                <SegmentedControl label="Signature method" value={seg} onChange={setSeg} options={[{ value: 'draw', label: 'Draw' }, { value: 'type', label: 'Type' }, { value: 'upload', label: 'Upload' }]} />
                <SegmentedControl size="sm" label="Billing period" value={period} onChange={setPeriod} options={[{ value: 'monthly', label: 'Monthly' }, { value: 'annual', label: 'Annual' }]} />
              </div>
            </div>
          </Specimen>
        </div>
        <div className="qs-gallery__cols">
          <Dropzone onFiles={(f) => toast({ message: `Picked ${f[0]?.name}` })} hint="PDF, up to 25 MB" />
          <div className="qs-gallery__stack">
            <Dropzone variant="compact" title="Add another PDF" hint="PDF, up to 25 MB" onFiles={() => undefined} />
            <Dropzone variant="compact" title="Drop your logo here" hint="PNG or JPEG" error="That file is larger than 2 MB." chooseLabel={false} onFiles={() => undefined} />
          </div>
        </div>
      </Section>

      <Section title="Status and identity" description="Badges are 22px rounded rectangles: icon + label + colour. IDs are mono with one-click copy.">
        <Specimen label="Envelope status (md, sm)">
          <div className="qs-gallery__row">
            {STATUSES.map((s) => (
              <StatusBadge key={`${s.status}-${s.action}`} status={s.status} actionRequired={s.action} />
            ))}
          </div>
          <div className="qs-gallery__row">
            {STATUSES.map((s) => (
              <StatusBadge key={`${s.status}-${s.action}-sm`} size="sm" status={s.status} actionRequired={s.action} />
            ))}
          </div>
        </Specimen>
        <Specimen label="Recipients">
          <div className="qs-gallery__row">
            {RECIPIENT_STATUSES.map((s) => (
              <RecipientStatusChip key={s} status={s} role="signer" />
            ))}
            <RecipientStatusChip status="sent" role="cc" />
          </div>
          <div className="qs-gallery__row">
            {PEOPLE.slice(0, 8).map((p, i) => (
              <RecipientAvatar key={p} name={p} colorIndex={i} size={32} />
            ))}
            <RecipientAvatar name={PEOPLE[8]!} colorIndex={0} size={32} dashed />
            <RecipientAvatar name="Legal team" email="legal@example.com" colorIndex={null} size={32} />
            <RecipientAvatar name="Legal team" colorIndex={null} variant="cc" />
            <span className="qs-gallery__divider" aria-hidden />
            <AvatarGroup people={[...PEOPLE.slice(0, 3).map((name, i) => ({ id: name, name, colorIndex: i })), { id: 'cc', name: 'Legal team', colorIndex: null }]} />
            <AvatarGroup people={PEOPLE.map((name, i) => ({ id: name, name, colorIndex: i % 8 }))} />
          </div>
        </Specimen>
        <Specimen label="Progress, plans, IDs">
          <div className="qs-gallery__row">
            <ProgressMeter done={0} total={2} />
            <ProgressMeter done={1} total={3} />
            <ProgressMeter done={3} total={3} />
            <ProgressMeter done={9} total={20} />
            <span className="qs-gallery__divider" aria-hidden />
            <PlanBadge plan="Pro" />
            <PlanBadge plan="Business" />
            <PlanBadge plan="Team" locked={false} />
          </div>
          <div className="qs-gallery__row">
            <CopyableId value="env_01jh8k2v9m3q4r5s6t7u" label="envelope ID" />
            <CopyableId value="whsec_8f2c41d09e7a6b5c" label="signing secret" head={10} tail={4} />
            <CopyableId value="rcp_01jh5r1a" label="recipient ID" size="sm" />
            <HashText value="a3f9c1d2e4b5a6978877665544332211ffeeddccbbaa99887766554433221100" what="document hash" />
          </div>
        </Specimen>
      </Section>

      <Section title="Lists and navigation" description="Filter chips are dashed until set. Tables are compact: 44px rows, right-aligned tabular figures.">
        <div className="qs-gallery__toolbar">
          <Tabs
            label="Filter envelopes"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'action', label: 'Action required', count: 2 },
              { value: 'waiting', label: 'Waiting for others', count: 5 },
              { value: 'completed', label: 'Completed' },
              { value: 'drafts', label: 'Drafts' },
              { value: 'all', label: 'All' },
            ]}
          />
        </div>
        <div className="qs-gallery__filters">
          <div className="qs-gallery__search">
            <SearchField value={q} onValueChange={setQ} placeholder="Search by title or recipient" />
          </div>
          <FilterChip label="Status" value={status} onChange={setStatus} options={[{ value: 'sent', label: 'Waiting for others' }, { value: 'completed', label: 'Completed' }, { value: 'declined', label: 'Declined' }]} />
          <FilterChip label="Sender" value={sender} onChange={setSender} options={[{ value: 'me', label: 'Sent by me' }, { value: 'team', label: 'Anyone in the team' }]} />
          <FilterChip label="Date" value={date} onChange={setDate} options={[{ value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' }]} />
          <span className="qs-gallery__count">4 results</span>
        </div>
        <Table
          caption="Envelopes"
          rows={ROWS}
          rowKey={(r) => r.id}
          onRowClick={(r) => toast({ message: `Open ${r.title}` })}
          columns={[
            { key: 'title', header: 'Title', mobile: 'primary', cell: (r) => (<div><a href="#t" className="qs-gallery__title">{r.title}</a><div className="qs-gallery__meta">to {r.to}</div></div>) },
            { key: 'status', header: 'Status', mobile: 'secondary', cell: (r) => <StatusBadge status={r.status} actionRequired={r.action} /> },
            { key: 'rec', header: 'Recipients', cell: (r) => <ProgressMeter done={r.done} total={r.total} /> },
            { key: 'id', header: 'ID', mobile: 'hidden', cell: (r) => <CopyableId value={r.id} label="envelope ID" size="sm" /> },
            { key: 'updated', header: 'Updated', align: 'end', cell: (r) => <span className="qs-gallery__meta">{r.updated}</span> },
            { key: 'menu', header: <span className="qs-visually-hidden">Actions</span>, align: 'end', mobile: 'hidden', width: '56px', cell: (r) => <Menu label={`Actions for ${r.title}`} items={[{ label: 'View' }, { label: 'Download original' }]} /> },
          ]}
        />
        <Pagination hasPrevious hasNext onPrevious={() => undefined} onNext={() => undefined} rangeLabel="1–25 of 140" />
        <Table caption="Loading" rows={[] as Row[]} rowKey={(r) => r.id} loading skeletonRows={2} columns={[{ key: 'a', header: 'Title', cell: () => null }, { key: 'b', header: 'Status', cell: () => null }, { key: 'c', header: 'Updated', align: 'end', cell: () => null }]} />
        <div className="qs-gallery__cols">
          <Specimen label="Pills tabs, breadcrumb">
            <div className="qs-gallery__stack">
              <Tabs variant="pills" label="Period" value={filterTab} onChange={setFilterTab} items={[{ value: 'all', label: 'All time' }, { value: 'month', label: 'This month', count: 12 }, { value: 'week', label: 'This week' }]} />
              <Breadcrumb items={[{ label: 'Envelopes', to: '/dev/ui' }, { label: 'Lease renewal 2027' }]} />
            </div>
          </Specimen>
          <Specimen label="Stepper">
            <Stepper
              steps={[
                { label: 'Documents', state: 'complete', onClick: () => undefined },
                { label: 'Recipients', state: 'current' },
                { label: 'Fields', state: 'error' },
                { label: 'Review', state: 'upcoming' },
              ]}
            />
          </Specimen>
        </div>
      </Section>

      <Section title="Object page" description="Main column with an events timeline (expand for the raw event); details rail on the right.">
        <div className="qs-gallery__object">
          <Card title="Activity" description="Newest first. Times are local; hover for UTC.">
            <Timeline
              items={[
                { id: '1', tone: 'success', title: 'Priya Natarajan signed', meta: 'from 203.0.113.7 · Chrome on macOS', time: '2027-01-03T14:05:09Z', raw: EVENT },
                { id: '2', tone: 'accent', title: 'Priya Natarajan viewed the document', time: '2027-01-03T13:58:00Z', details: <KeyValueList items={[{ label: 'IP address', value: '203.0.113.7' }, { label: 'Event hash', value: <HashText value="9f2c41d09e7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3ae01a" what="event hash" /> }]} /> },
                { id: '3', title: 'Envelope sent to 1 signer', meta: 'by Dana Okafor', time: '2027-01-03T09:12:00Z' },
              ]}
            />
          </Card>
          <Card>
            <DetailsList
              title="Details"
              items={[
                { label: 'Envelope ID', value: <CopyableId value="env_01jh5r0t6w1k" label="envelope ID" /> },
                { label: 'Status', value: <StatusBadge status="completed" /> },
                { label: 'Sent', value: '3 Jan 2027, 09:12', hint: 'by Dana Okafor' },
                { label: 'Document hash', value: <HashText value="a3f9c1d2e4b5a6978877665544332211ffeeddccbbaa99887766554433221100" what="document hash" /> },
                { label: 'Expires', value: '2 Feb 2027' },
              ]}
            />
          </Card>
        </div>
        <div className="qs-gallery__cols">
          <Card title="Envelope details" description="KeyValueList, columns layout">
            <KeyValueList
              items={[
                { label: 'Envelope ID', value: <CopyableId value="env_01jh8k2v9m3q" label="envelope ID" size="sm" /> },
                { label: 'Signing order', value: 'One after another' },
                { label: 'Reminders', value: 'Every 3 days' },
              ]}
            />
          </Card>
          <Card title="Usage" description="Card with actions" actions={<Button size="sm">Manage</Button>}>
            <div className="qs-gallery__stack">
              <div className="qs-gallery__usage"><span>Envelopes this month</span><span className="qs-tabular">7 of 10</span></div>
              <ProgressBar value={0.7} label="Envelopes used" />
            </div>
          </Card>
        </div>
      </Section>

      <Section title="Code" description="Mono, copy button, a light tint in our palette.">
        <div className="qs-gallery__cols">
          <CodeBlock language="bash" title="cURL" code={CURL} wrap />
          <CodeBlock language="json" title="Webhook payload" code={JSON.stringify(EVENT, null, 2)} />
        </div>
        <CodeBlock language="js" tone="inverse" title="Node.js" code={`import { Quillsign } from '@quillsign/node'\n\nconst qs = new Quillsign(process.env.QUILLSIGN_API_KEY)\n// Send and wait for the first signature\nconst envelope = await qs.envelopes.send({ templateId: 'tpl_01jh8k', signers: 2 })`} />
      </Section>

      <Section title="Feedback" description="Notices persist inline; toasts confirm; skeletons match the final layout.">
        <div className="qs-gallery__stack">
          <Notice tone="info" title="Branding is part of Pro." action={<Button size="sm">See plans</Button>}>Your logo and colour on signer pages and emails.</Notice>
          <Notice tone="success">Reminder sent to Dana Okafor.</Notice>
          <Notice tone="warning" title="You’re at your monthly limit." onDismiss={() => undefined}>You’ve sent 10 of 10 envelopes this month.</Notice>
          <Notice tone="error">Couldn’t open that PDF. It may be damaged.</Notice>
        </div>
        <div className="qs-gallery__cols">
          <Specimen label="Overlays and toasts">
            <div className="qs-gallery__row">
              <Button onClick={() => toast({ message: 'Link copied', tone: 'success' })}>Success toast</Button>
              <Button onClick={() => toast({ message: 'Envelope deleted', action: { label: 'Undo', onClick: () => undefined } })}>Toast with undo</Button>
              <Button onClick={() => toast({ message: 'Couldn’t send the reminder.', tone: 'error' })}>Error toast</Button>
              <Button onClick={() => setModal(true)}>Modal</Button>
              <Button variant="danger-subtle" onClick={() => setConfirm(true)}>Void…</Button>
              <Button onClick={() => setShortcuts(true)}>Shortcuts</Button>
              <Button onClick={() => setBusy(true)}>Busy overlay</Button>
            </div>
            <ProgressBar value={0.62} label="Uploading" />
          </Specimen>
          <Specimen label="Skeletons">
            <div className="qs-gallery__skeleton">
              <Skeleton variant="circle" />
              <div className="qs-gallery__stack qs-gallery__grow">
                <Skeleton variant="title" />
                <SkeletonText lines={2} />
              </div>
              <Skeleton variant="badge" />
            </div>
          </Specimen>
        </div>
      </Section>

      <Section title="Empty states" description="Icon well, one sentence, a primary action and an optional quiet link.">
        <div className="qs-gallery__cols">
          <Card padding="none">
            <EmptyState
              icon={<Files />}
              title="No envelopes yet"
              description="Send a PDF to one or more people and track it here."
              action={<Button variant="primary" leadingIcon={<Plus aria-hidden />}>New envelope</Button>}
              secondary={<a href="/">Or sign something yourself with Quick Sign</a>}
            />
          </Card>
          <Card padding="none">
            <EmptyState icon={<Inbox />} title="Nothing needs your signature." description="When someone sends you an envelope, it shows up here." />
          </Card>
        </div>
      </Section>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Send this envelope?"
        description="Dana Okafor and Mo Kim get an email with a link to sign."
        footer={<><Button onClick={() => setModal(false)}>Cancel</Button><Button variant="primary" leadingIcon={<Send aria-hidden />} onClick={() => setModal(false)}>Send envelope</Button></>}
      >
        <div className="qs-stack">
          <TextField label="Subject" defaultValue="Please sign: Lease renewal 2027" />
          <Textarea label="Message" rows={3} placeholder="Add a short note (optional)" />
        </div>
      </Modal>
      <ConfirmDialog
        open={confirm}
        title="Void this envelope?"
        body="Signers can no longer open it. This can’t be undone."
        confirmLabel="Void envelope"
        reason={{ label: 'Reason', placeholder: 'Shown to recipients', required: true }}
        onCancel={() => setConfirm(false)}
        onConfirm={() => setConfirm(false)}
      />
      <ShortcutSheet
        open={shortcuts}
        onClose={() => setShortcuts(false)}
        groups={[
          { title: 'General', shortcuts: [{ keys: ['/'], label: 'Search' }, { keys: ['n'], label: 'New envelope' }, { keys: ['?'], label: 'Show shortcuts' }] },
          { title: 'Navigation', shortcuts: [{ keys: ['g', 'e'], label: 'Go to envelopes' }, { keys: ['g', 's'], label: 'Go to settings' }, { keys: ['Esc'], label: 'Close dialog' }] },
        ]}
      />
      {busy && <BusyOverlay message="Preparing your signed PDF…" />}
    </main>
  )
}
