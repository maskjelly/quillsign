import { CircleCheck, CopyPlus, Trash, TriangleExclamationPoint } from 'lucide-react'
import { FieldKindIcon } from '../../../components/pdf/FieldKindIcon'
import { FIELD_KIND_META, isTextLikeKind } from '../../../components/pdf/recipients'
import { LINE_FACTOR } from '../../../lib/text'
import { Button, Kbd, plural, Select, Switch, TextField } from '../../../ui'
import { RecipientDot } from '../../envelope/kit'
import { isCycledColor, type DraftField, type DraftRecipient } from '../model'
import { MAX_FONT, MIN_FONT } from './placement'

/**
 * Builder inspector (DESIGN.md §5.6 step 3, right panel 300px): properties of the selected field, or
 * a per-recipient checklist (field count, signature present) when nothing is selected.
 */
export function Inspector({
  field,
  signers,
  fields,
  onChange,
  onDelete,
  onDuplicate,
  onPickRecipient,
}: {
  field: DraftField | null
  signers: DraftRecipient[]
  fields: DraftField[]
  onChange: (patch: Partial<DraftField>) => void
  onDelete: () => void
  onDuplicate: () => void
  onPickRecipient: (key: string) => void
}) {
  if (!field) return <Checklist signers={signers} fields={fields} onPick={onPickRecipient} />
  const meta = FIELD_KIND_META[field.kind]
  const textLike = isTextLikeKind(field.kind)
  return (
    <div className="qsc-inspector-body">
      <h2 className="qsc-pane-label">Selected field</h2>
      <div className="qsc-insp-type">
        <span className="qsc-icon-well">
          <FieldKindIcon kind={field.kind} />
        </span>
        <div>
          <strong>{meta.label}</strong>
          {meta.auto && <span className="qsx-hint">Filled in automatically when they sign</span>}
        </div>
      </div>

      <Select
        label="Recipient"
        value={field.recipientKey}
        options={signers.map((s) => ({ value: s.key, label: s.name || s.email || 'Unnamed signer' }))}
        onChange={(e) => onChange({ recipientKey: e.target.value })}
      />

      {!meta.auto && (
        <Switch
          label="Required"
          description={field.required ? 'They can’t finish without it.' : 'They may leave it empty.'}
          checked={field.required}
          onCheckedChange={(required) => onChange({ required })}
        />
      )}

      {field.kind === 'text' && (
        <TextField
          label="Hint for the signer"
          value={field.label ?? ''}
          maxLength={60}
          placeholder="e.g. Job title"
          onChange={(e) => onChange({ label: e.target.value || null })}
        />
      )}

      {textLike && (
        <TextField
          label="Font size"
          className="qsc-num"
          type="number"
          min={MIN_FONT}
          max={MAX_FONT}
          step={0.5}
          value={field.fontSize ?? 11}
          trailing={<span className="qsc-unit">pt</span>}
          onChange={(e) => {
            const size = Math.max(MIN_FONT, Math.min(MAX_FONT, Number(e.target.value) || 11))
            onChange({ fontSize: size, h: size * LINE_FACTOR })
          }}
        />
      )}

      <div className="qsc-insp-actions">
        <Button size="sm" leadingIcon={<CopyPlus size={14} aria-hidden />} onClick={onDuplicate}>
          Duplicate
        </Button>
        <Button size="sm" variant="danger-subtle" leadingIcon={<Trash size={14} aria-hidden />} onClick={onDelete}>
          Delete field
        </Button>
      </div>
      <p className="qsx-hint qsc-keys">
        Arrow keys nudge (Shift for 10pt). <Kbd>⌘C</Kbd> / <Kbd>⌘V</Kbd> copy and paste, <Kbd>⌘D</Kbd> duplicates, <Kbd>Del</Kbd> removes.
      </p>
    </div>
  )
}

function Checklist({ signers, fields, onPick }: { signers: DraftRecipient[]; fields: DraftField[]; onPick: (key: string) => void }) {
  return (
    <div className="qsc-inspector-body">
      <h2 className="qsc-pane-label">Fields per signer</h2>
      {signers.length === 0 && <p className="qsx-hint">Add a signer first.</p>}
      <ul className="qsc-checklist">
        {signers.map((s, i) => {
          const own = fields.filter((f) => f.recipientKey === s.key)
          const hasSig = own.some((f) => f.kind === 'signature')
          return (
            <li key={s.key}>
              <button type="button" onClick={() => onPick(s.key)}>
                <RecipientDot colorIndex={s.colorIndex} dashed={isCycledColor(signers, s.key)} />
                <span className="qsc-checklist-name">
                  <strong>{s.name || s.email}</strong>
                  <span>{plural(own.length, 'field')}</span>
                </span>
                {hasSig ? (
                  <span className="qsc-check-ok">
                    <CircleCheck size={15} aria-hidden /> Signature
                  </span>
                ) : (
                  <span className="qsc-check-warn">
                    <TriangleExclamationPoint size={15} aria-hidden /> No signature
                  </span>
                )}
                {i < 8 && (
                  <span className="qsc-kbd-hint" aria-hidden>
                    <Kbd>{i + 1}</Kbd>
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      <p className="qsx-hint">Every signer needs at least one signature field before you can send.</p>
    </div>
  )
}
