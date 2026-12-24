import { describe, expect, it } from 'vitest'
import { analyzeCsv, BULK_SEND_MAX_ROWS, headerKey, type BulkTemplate } from './analyze'
import { parseCsv } from './csv'

const TEMPLATE: BulkTemplate = {
  id: 'tpl_1',
  title: 'Residential lease',
  subject: null,
  message: null,
  roles: [
    { id: 'trl_l', name: 'Landlord', role: 'signer' },
    { id: 'trl_t', name: 'Tenant', role: 'signer' },
  ],
  fields: [
    { id: 'tfl_sig', roleId: 'trl_t', kind: 'signature', label: null },
    { id: 'tfl_unit', roleId: 'trl_t', kind: 'text', label: 'Unit number' },
    { id: 'tfl_pets', roleId: 'trl_t', kind: 'checkbox', label: 'Pets allowed' },
    { id: 'tfl_name', roleId: 'trl_t', kind: 'name', label: 'Full name' },
  ],
}
const HEADER = 'Landlord name,Landlord email,Tenant name,Tenant email'

describe('parseCsv', () => {
  it('reads quoted cells, doubled quotes, embedded newlines, CRLF and a BOM', () => {
    const { records, errors } = parseCsv('\uFEFFa,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n\r\nlast,,\n')
    expect(errors).toEqual([])
    expect(records.map((r) => r.cells)).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', 'line1\nline2'],
      ['last', '', ''],
    ])
    expect(records.map((r) => r.line)).toEqual([1, 2, 5])
  })

  it('reports an unterminated quote and stray quotes with their line', () => {
    expect(parseCsv('a,b\n"open,x\n').errors).toEqual([{ line: 2, record: 1, message: expect.stringMatching(/never closed/) }])
    const stray = parseCsv('a,b\nx"y,z\n"q"r,s\n')
    expect(stray.errors.map((e) => [e.line, e.record])).toEqual([
      [2, 1],
      [3, 2],
    ])
    expect(stray.records.map((r) => r.broken)).toEqual([false, true, true])
  })
})

describe('analyzeCsv', () => {
  it('maps per-role columns case/punctuation-insensitively, plus field prefills and title', () => {
    const csv = [
      'landlord_name,LANDLORD EMAIL,Tenant Name,tenant.email,Tenant access code,Field: Unit number,field_pets_allowed,Title,Notes',
      'Lena Park,LENA@example.com,Tomas Reyes,tomas@example.com,,12B,yes,Lease 12B,ignored',
      'Lena Park,lena@example.com,Ana Silva,ana@example.com,secret1,,no,,',
    ].join('\n')
    const a = analyzeCsv(TEMPLATE, csv)
    expect(a.errors).toEqual([])
    expect(a.rowCount).toBe(2)
    expect(a.warnings).toEqual(['These columns are ignored: "Notes".'])
    expect(a.columns?.fields).toEqual([
      { label: 'Unit number', column: 'Field: Unit number', fieldCount: 1 },
      { label: 'Pets allowed', column: 'field_pets_allowed', fieldCount: 1 },
    ])
    expect(a.rows[0]!.data).toEqual({
      title: 'Lease 12B',
      recipients: [
        { roleId: 'trl_l', roleName: 'Landlord', name: 'Lena Park', email: 'lena@example.com', accessCode: null },
        { roleId: 'trl_t', roleName: 'Tenant', name: 'Tomas Reyes', email: 'tomas@example.com', accessCode: null },
      ],
      prefill: { tfl_unit: '12B', tfl_pets: 'true' },
    })
    expect(a.rows[1]!.data.title).toBe('Residential lease')
    expect(a.rows[1]!.data.recipients[1]!.accessCode).toBe('secret1')
    expect(a.rows[1]!.data.prefill).toEqual({ tfl_pets: 'false' })
    expect(a.preview).toHaveLength(2)
  })

  it('reports missing role columns and unknown field columns as file errors', () => {
    const a = analyzeCsv(TEMPLATE, 'Landlord name,Landlord email,Tenant name,field: Signature\nA,a@example.com,B,x\n')
    expect(a.errors.filter((e) => e.row === null).map((e) => e.message)).toEqual([
      'The column "field: Signature" does not match a text or checkbox field of this template. Check the field label.',
      'Add a "Tenant email" column.',
    ])
    expect(a.rows).toEqual([])
  })

  it('reports row-level errors with row number and column', () => {
    const csv = [
      `${HEADER},Field: Pets allowed`,
      'Lena,lena@example.com,Tomas,tomas@example.com,maybe', // bad checkbox
      ',lena@example.com,Tomas,not-an-email,', // missing name + bad email
      'Lena,same@example.com,Tomas,same@example.com,', // same person twice
      'Lena,lena@example.com,Tomas', // too few values
      ',,,,', // blank spreadsheet row: skipped
      'Lena,lena@example.com,Tomas,tomas@example.com,x', // fine
    ].join('\n')
    const a = analyzeCsv(TEMPLATE, csv)
    expect(a.rowCount).toBe(5)
    expect(a.rows.map((r) => r.row)).toEqual([6])
    expect(a.errors).toEqual([
      { row: 1, column: 'Field: Pets allowed', message: expect.stringMatching(/yes or no/) },
      { row: 2, column: 'Landlord name', message: 'Enter a name.' },
      { row: 2, column: 'Tenant email', message: 'Enter a valid email address.' },
      { row: 3, column: 'Tenant email', message: 'Each person can fill only one role.' },
      { row: 4, column: null, message: 'This row has 3 values but the header has 5 columns.' },
    ])
  })

  it('rejects malformed CSV structure, empty files and files without rows', () => {
    const broken = analyzeCsv(TEMPLATE, `${HEADER}\n"Lena,lena@example.com,Tomas,tomas@example.com\n`)
    expect(broken.errors).toEqual([{ row: 1, column: null, message: expect.stringMatching(/Line 2: A quoted value is never closed/) }])
    expect(broken.rows).toEqual([])

    expect(analyzeCsv(TEMPLATE, '').errors[0]!.message).toMatch(/empty/)
    expect(analyzeCsv(TEMPLATE, '\n\n').errors[0]!.message).toMatch(/empty/)
    expect(analyzeCsv(TEMPLATE, `${HEADER}\n`).errors[0]!.message).toMatch(/no recipients/)
    expect(analyzeCsv(TEMPLATE, 'PK\u0003\u0004\u0000\u0000binary').errors[0]!.message).toMatch(/not a CSV/)
    expect(analyzeCsv(TEMPLATE, 'Landlord name,landlord-name\n').errors[0]!.message).toMatch(/are the same/)
  })

  it(`caps a batch at ${BULK_SEND_MAX_ROWS} rows`, () => {
    const rows = Array.from({ length: BULK_SEND_MAX_ROWS + 1 }, (_, i) => `L${i},l${i}@example.com,T${i},t${i}@example.com`)
    const a = analyzeCsv(TEMPLATE, [HEADER, ...rows].join('\n'))
    expect(a.errors.some((e) => e.row === null && /at most 500/.test(e.message))).toBe(true)
    const ok = analyzeCsv(TEMPLATE, [HEADER, ...rows.slice(0, BULK_SEND_MAX_ROWS)].join('\n'))
    expect(ok.errors).toEqual([])
    expect(ok.rows).toHaveLength(BULK_SEND_MAX_ROWS)
  })

  it('accepts plain name/email headers for a single-role template', () => {
    const single: BulkTemplate = { ...TEMPLATE, roles: [{ id: 'trl_c', name: 'Client', role: 'signer' }], fields: [] }
    const a = analyzeCsv(single, 'Name,Email\nAda,ada@example.com\n')
    expect(a.errors).toEqual([])
    expect(a.rows[0]!.data.recipients).toEqual([{ roleId: 'trl_c', roleName: 'Client', name: 'Ada', email: 'ada@example.com', accessCode: null }])
    expect(headerKey('  Client__E-mail ')).toBe('client e mail')
  })
})
