import { FeatureGate } from '../../app/FeatureGate'
import { Checkbox, Notice, TextField } from '../../ui'
import { SectionHeader, SettingsGroup } from './SettingsLayout'
import { SECTIONS } from './sections'

const META = SECTIONS.find((s) => s.id === 'webhooks')!
const EVENTS = [
  { id: 'envelope.sent', label: 'Envelope sent' },
  { id: 'recipient.signed', label: 'A recipient signed' },
  { id: 'recipient.declined', label: 'A recipient declined' },
  { id: 'envelope.completed', label: 'Envelope completed' },
  { id: 'envelope.voided', label: 'Envelope voided or expired' },
]

/** Community code, cloud Pro (decision product:plans). Endpoints ship after v1, so the form is shown read-only. */
export function WebhooksSection() {
  return (
    <>
      <SectionHeader title={META.label} description={META.description} />
      <FeatureGate feature="webhooks" title="Webhooks" description="Quillsign calls your URL with a signed JSON payload whenever an envelope changes.">
        <Notice tone="info">Webhooks aren’t switched on in this version of Quillsign yet. This is what you’ll be able to set up.</Notice>
        <fieldset className="qs-settings__fieldset" disabled>
          <SettingsGroup title="Endpoint">
            <TextField label="URL" type="url" placeholder="https://example.com/quillsign/webhook" hint="Must use HTTPS. We sign every request with a secret shown once." />
          </SettingsGroup>
          <SettingsGroup title="Events">
            <div className="qs-settings__checks">
              {EVENTS.map((e) => (
                <Checkbox key={e.id} label={e.label} description={<code>{e.id}</code>} defaultChecked={e.id === 'envelope.completed'} />
              ))}
            </div>
          </SettingsGroup>
        </fieldset>
      </FeatureGate>
    </>
  )
}
