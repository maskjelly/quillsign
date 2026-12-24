import type { BulkSendRowError, BulkSendRowPreview, BulkSendValidation } from '@quillsign/core'
import { Card, KeyValueList, Notice, plural, Table, type Column } from './community'

const errorColumns: Column<BulkSendRowError & { key: number }>[] = [
  {
    key: 'row',
    header: 'Row',
    width: '84px',
    mobile: 'meta',
    cell: (e) => <span className="qs-bulk__num">{e.row === null ? 'File' : e.row}</span>,
  },
  {
    key: 'column',
    header: 'Column',
    width: '220px',
    mobile: 'secondary',
    cell: (e) => (e.column ? <code className="qs-bulk__colname">{e.column}</code> : <span className="qs-bulk__muted">Whole row</span>),
  },
  { key: 'message', header: 'Problem', mobile: 'primary', cell: (e) => e.message },
]

const previewColumns: Column<BulkSendRowPreview>[] = [
  { key: 'row', header: 'Row', width: '84px', mobile: 'meta', cell: (p) => <span className="qs-bulk__num">{p.row}</span> },
  { key: 'title', header: 'Envelope title', mobile: 'primary', cell: (p) => p.title },
  {
    key: 'recipients',
    header: 'Recipients',
    mobile: 'secondary',
    cell: (p) => (
      <ul className="qs-bulk__people">
        {p.recipients.map((r) => (
          <li key={r.roleName}>
            <span className="qs-bulk__role">{r.roleName}</span> {r.name} <span className="qs-bulk__muted">{r.email}</span>
          </li>
        ))}
      </ul>
    ),
  },
]

/** Step 3: what the server found in the file. Nothing is stored or sent at this point. */
export function ValidationReport({ validation }: { validation: BulkSendValidation }) {
  const { rowCount, validRowCount, errorCount, errors, warnings, preview, columns } = validation
  const blocked = errorCount > 0

  const mapping = columns
    ? [
        ...columns.roles.map((r) => ({
          label: r.roleName,
          value: (
            <span className="qs-bulk__codes">
              <code className="qs-bulk__colname">{r.name}</code>
              <code className="qs-bulk__colname">{r.email}</code>
              {r.accessCode && <code className="qs-bulk__colname">{r.accessCode}</code>}
            </span>
          ),
        })),
        ...(columns.fields.length
          ? [
              {
                label: 'Prefilled fields',
                value: (
                  <span className="qs-bulk__codes">
                    {columns.fields.map((f) => (
                      <code key={f.column} className="qs-bulk__colname" title={`${plural(f.fieldCount, 'field')} labelled “${f.label}”`}>
                        {f.column}
                      </code>
                    ))}
                  </span>
                ),
              },
            ]
          : []),
        {
          label: 'Envelope title',
          value: columns.title ? <code className="qs-bulk__colname">{columns.title}</code> : <span className="qs-bulk__muted">The template title</span>,
        },
      ]
    : []

  return (
    <Card title="3. Review" description="Nothing has been sent yet." className="qs-bulk__step">
      <dl className="qs-bulk__stats">
        <div>
          <dt>Rows</dt>
          <dd>{rowCount}</dd>
        </div>
        <div>
          <dt>Ready to send</dt>
          <dd>{validRowCount}</dd>
        </div>
        <div className={blocked ? 'is-bad' : undefined}>
          <dt>Problems</dt>
          <dd>{errorCount}</dd>
        </div>
      </dl>

      {blocked ? (
        <Notice tone="error" title={`${plural(errorCount, 'problem')} to fix before sending`}>
          Correct {errorCount === 1 ? 'it' : 'them'} in your spreadsheet and upload the file again. Row numbers count from the first line under the headers.
        </Notice>
      ) : (
        <Notice tone="success" title={`All ${plural(validRowCount, 'row')} look good.`}>
          Each row becomes its own envelope, sent from your account.
        </Notice>
      )}

      {warnings.map((w) => (
        <Notice key={w} tone="warning">
          {w}
        </Notice>
      ))}

      {blocked && errors.length > 0 && (
        <div className="qs-bulk__block">
          <Table caption="Problems in the file" columns={errorColumns} rows={errors.map((e, i) => ({ ...e, key: i }))} rowKey={(e) => String(e.key)} />
          {errorCount > errors.length && (
            <p className="qs-bulk__muted qs-bulk__note">
              Showing the first {errors.length} of {errorCount} problems.
            </p>
          )}
        </div>
      )}

      {mapping.length > 0 && (
        <div className="qs-bulk__block">
          <h4 className="qs-bulk__subhead">How columns are used</h4>
          <KeyValueList items={mapping} className="qs-bulk__mapping" />
        </div>
      )}

      {preview.length > 0 && (
        <div className="qs-bulk__block">
          <h4 className="qs-bulk__subhead">
            Preview{validRowCount > preview.length ? ` · first ${preview.length} of ${validRowCount}` : ''}
          </h4>
          <Table caption="Envelopes that will be sent" columns={previewColumns} rows={preview} rowKey={(p) => String(p.row)} />
        </div>
      )}
    </Card>
  )
}
