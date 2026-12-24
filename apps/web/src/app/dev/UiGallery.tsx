import { useState, type ReactNode } from 'react'
import type { EnvelopeStatus, RecipientStatus } from '@quillsign/core'
import { Download, FileText, Inbox, Mail, Pencil, Plus, Send, Trash2 } from 'lucide-react'
import {
  AvatarGroup, Breadcrumb, Button, Card, Checkbox, ConfirmDialog, Dropzone, EmptyState, HashText, IconButton, Kbd,
  KeyValueList, LinkButton, Menu, Modal, Notice, Pagination, PlanBadge, ProgressBar, ProgressMeter, Radio,
  RecipientAvatar, RecipientStatusChip, SearchField, SegmentedControl, Select, Skeleton, Spinner, StatusBadge, Stepper,
  Switch, Table, Tabs, Textarea, TextField, Timeline, useToast,
} from '../../ui'
import { setThemePreference, getThemePreference, type ThemePreference } from '../theme'
import './gallery.css'

// Dev-only gallery of every UI kit variant (task #25). Route /dev/ui exists only in `vite dev`.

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

interface Row { id: string; title: string; to: string; status: EnvelopeStatus; action?: boolean; done: number; total: number }
const ROWS: Row[] = [
  { id: '1', title: 'Lease renewal 2027', to: 'Dana Okafor, Mo Kim', status: 'sent', action: true, done: 0, total: 2 },
  { id: '2', title: 'NDA – Halcyon Labs', to: 'Jules Ribeiro', status: 'sent', done: 1, total: 2 },
  { id: '3', title: 'Contractor agreement', to: 'Priya Natarajan', status: 'completed', done: 1, total: 1 },
]

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="qs-gallery__section">
      <h2>{title}</h2>
      {children}
    </section>
  )
}

export default function UiGallery() {
  const { toast } = useToast()
  const [theme, setTheme] = useState<ThemePreference>(getThemePreference())
  const [seg, setSeg] = useState<'draw' | 'type' | 'upload'>('draw')
  const [tab, setTab] = useState('action')
  const [on, setOn] = useState(true)
  const [q, setQ] = useState('')
  const [modal, setModal] = useState(false)
  const [confirm, setConfirm] = useState(false)

  return (
    <main className="qs-gallery">
      <header className="qs-gallery__head">
        <h1>UI kit</h1>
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

      <Section title="Buttons">
        <div className="qs-gallery__row">
          <Button variant="primary" leadingIcon={<Send aria-hidden />}>Send</Button>
          <Button>Secondary</Button>
          <Button variant="subtle">Subtle</Button>
          <Button variant="danger">Void envelope</Button>
          <Button variant="danger-subtle" leadingIcon={<Trash2 aria-hidden />}>Delete draft</Button>
          <Button variant="link">Link button</Button>
          <Button variant="primary" loading>Sending</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="qs-gallery__row">
          <Button variant="primary" size="sm">Small</Button>
          <Button variant="primary" size="md">Medium</Button>
          <Button variant="primary" size="lg">Large 44</Button>
          <LinkButton to="/dev/ui" variant="secondary" leadingIcon={<Plus aria-hidden />}>LinkButton</LinkButton>
          <IconButton label="Download"><Download size={18} aria-hidden /></IconButton>
          <IconButton label="Edit" size="lg"><Pencil size={20} aria-hidden /></IconButton>
          <Menu
            label="Actions for Lease renewal"
            items={[
              { label: 'View', icon: <FileText /> },
              { label: 'Remind…', icon: <Mail /> },
              { label: 'Void…', icon: <Trash2 />, tone: 'danger' },
            ]}
          />
          <Spinner label="Loading" />
          <Kbd>/</Kbd>
        </div>
      </Section>

      <Section title="Inputs">
        <div className="qs-gallery__grid">
          <TextField label="Email" type="email" placeholder="dana@example.com" hint="We’ll send the signing link here." />
          <TextField label="Password" type="password" revealable defaultValue="correct horse" />
          <TextField label="Name" error="Enter your name." />
          <Select label="Expires after" options={[{ value: '30', label: '30 days' }, { value: '7', label: '7 days' }]} />
          <Textarea label="Message" placeholder="Add a short note for your signers" />
          <SearchField value={q} onValueChange={setQ} placeholder="Search by title or recipient" shortcut />
        </div>
        <div className="qs-gallery__row">
          <Checkbox label="Set signing order" defaultChecked />
          <Radio name="g" label="Signer" defaultChecked />
          <Radio name="g" label="Gets a copy" />
          <Switch checked={on} onCheckedChange={setOn} label="Remember on this device" description="Saved in this browser only." />
          <SegmentedControl label="Signature method" value={seg} onChange={setSeg} options={[{ value: 'draw', label: 'Draw' }, { value: 'type', label: 'Type' }, { value: 'upload', label: 'Upload' }]} />
        </div>
        <Dropzone onFiles={(f) => toast({ message: `Picked ${f[0]?.name}` })} />
      </Section>

      <Section title="Status badges + recipients">
        <div className="qs-gallery__row">
          {STATUSES.map((s) => (
            <StatusBadge key={`${s.status}-${s.action}`} status={s.status} actionRequired={s.action} />
          ))}
        </div>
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
          <AvatarGroup people={PEOPLE.map((name, i) => ({ id: name, name, colorIndex: i % 8 }))} />
        </div>
        <div className="qs-gallery__row">
          <ProgressMeter done={0} total={2} />
          <ProgressMeter done={1} total={3} />
          <ProgressMeter done={3} total={3} />
          <ProgressMeter done={9} total={20} />
          <PlanBadge plan="Pro" />
          <PlanBadge plan="Enterprise" />
          <PlanBadge plan="Team" locked={false} />
        </div>
      </Section>

      <Section title="Feedback">
        <div className="qs-gallery__stack">
          <Notice tone="info" title="Branding is part of Pro." action={<Button size="sm">See plans</Button>}>Your logo and colour on signer pages and emails.</Notice>
          <Notice tone="success">Reminder sent to Dana Okafor.</Notice>
          <Notice tone="warning" onDismiss={() => undefined}>You’ve sent 10 of 10 envelopes this month.</Notice>
          <Notice tone="error">Couldn’t open that PDF. It may be damaged.</Notice>
          <ProgressBar value={0.62} label="Uploading" />
          <div className="qs-gallery__row">
            <Button onClick={() => toast({ message: 'Link copied', tone: 'success' })}>Show toast</Button>
            <Button onClick={() => toast({ message: 'Envelope deleted', action: { label: 'Undo', onClick: () => undefined } })}>Toast with undo</Button>
            <Button onClick={() => toast({ message: 'Couldn’t send the reminder.', tone: 'error' })}>Error toast</Button>
            <Button onClick={() => setModal(true)}>Open modal</Button>
            <Button variant="danger-subtle" onClick={() => setConfirm(true)}>Void…</Button>
          </div>
          <Skeleton width="60%" />
        </div>
      </Section>

      <Section title="Data display">
        <Tabs
          variant="pills"
          label="Filter envelopes"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'action', label: 'Action required', count: 2 },
            { value: 'waiting', label: 'Waiting for others', count: 5 },
            { value: 'completed', label: 'Completed' },
            { value: 'all', label: 'All' },
          ]}
        />
        <Table
          caption="Envelopes"
          rows={ROWS}
          rowKey={(r) => r.id}
          onRowClick={(r) => toast({ message: `Open ${r.title}` })}
          columns={[
            { key: 'title', header: 'Title', mobile: 'primary', cell: (r) => (<div><a href="#t" className="qs-gallery__title">{r.title}</a><div className="qs-gallery__meta">to {r.to}</div></div>) },
            { key: 'status', header: 'Status', mobile: 'secondary', cell: (r) => <StatusBadge status={r.status} actionRequired={r.action} /> },
            { key: 'rec', header: 'Recipients', cell: (r) => <ProgressMeter done={r.done} total={r.total} /> },
            { key: 'menu', header: <span className="qs-visually-hidden">Actions</span>, align: 'end', mobile: 'hidden', cell: (r) => <Menu label={`Actions for ${r.title}`} items={[{ label: 'View' }]} /> },
          ]}
        />
        <Table caption="Loading" rows={[] as Row[]} rowKey={(r) => r.id} loading skeletonRows={2} columns={[{ key: 'a', header: 'Title', cell: () => null }, { key: 'b', header: 'Status', cell: () => null }]} />
        <Pagination hasPrevious hasNext onPrevious={() => undefined} onNext={() => undefined} rangeLabel="26–50" />
        <div className="qs-gallery__grid">
          <Card title="Envelope details" description="Sent 3 Jan 2027">
            <KeyValueList
              items={[
                { label: 'Envelope ID', value: <HashText value="env_01jh8k2v9m3q4r5s6t7u8v9w0x" what="envelope ID" /> },
                { label: 'Document hash', value: <HashText value="a3f9c1d2e4b5a6978877665544332211ffeeddccbbaa99887766554433221100" what="document hash" /> },
                { label: 'Expires', value: '2 Feb 2027' },
              ]}
            />
          </Card>
          <Card title="Activity">
            <Timeline
              items={[
                { id: '1', tone: 'success', title: 'Priya Natarajan signed', meta: 'from 203.0.113.7', time: '2027-01-03T14:05:09Z', details: 'Event hash 9f2c…e01a' },
                { id: '2', tone: 'accent', title: 'Priya Natarajan viewed the document', time: '2027-01-03T13:58:00Z' },
                { id: '3', title: 'Envelope sent to 1 signer', time: '2027-01-03T09:12:00Z' },
              ]}
            />
          </Card>
        </div>
        <Stepper
          steps={[
            { label: 'Documents', state: 'complete', onClick: () => undefined },
            { label: 'Recipients', state: 'current' },
            { label: 'Fields', state: 'error' },
            { label: 'Review', state: 'upcoming' },
          ]}
        />
        <Breadcrumb items={[{ label: 'Envelopes', to: '/dashboard' }, { label: 'Lease renewal 2027' }]} />
        <Card padding="none">
          <EmptyState icon={<Inbox />} title="No envelopes yet" description="Send a PDF to one or more people and track it here." action={<Button variant="primary">New envelope</Button>} secondary={<a href="/">Or sign something yourself with Quick Sign</a>} />
        </Card>
      </Section>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Send this envelope?"
        description="Dana Okafor and Mo Kim get an email with a link to sign."
        footer={<><Button onClick={() => setModal(false)}>Cancel</Button><Button variant="primary" onClick={() => setModal(false)}>Send</Button></>}
      >
        <TextField label="Subject" defaultValue="Please sign: Lease renewal 2027" />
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
    </main>
  )
}
