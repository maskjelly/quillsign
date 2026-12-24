// Minimal RFC 4180 CSV reader for bulk send uploads. Strict on structure (unterminated quotes, stray quotes,
// ragged rows are errors), lenient on line endings (CRLF, LF, CR) and a leading UTF-8 BOM.
// Never evaluates anything: cells are plain strings.

export interface CsvParseError {
  /** 1-based physical line where the problem starts. */
  line: number
  /** 0-based index of the record (0 = header row). */
  record: number
  message: string
}

export interface CsvRecord {
  /** 1-based physical line where the record starts (records may span lines inside quotes). */
  line: number
  cells: string[]
  /** The record had a structural error (listed in errors); its cells are unreliable. */
  broken: boolean
}

export interface CsvParseResult {
  records: CsvRecord[]
  errors: CsvParseError[]
}

export interface CsvParseOptions {
  /** Stop after this many records (header included); the rest is reported as one error. */
  maxRecords?: number
  /** Longest accepted cell, in characters. */
  maxCellLength?: number
}

/** Parse CSV text into records. Blank lines (no characters at all) are skipped. */
export function parseCsv(text: string, opts: CsvParseOptions = {}): CsvParseResult {
  const maxRecords = opts.maxRecords ?? Number.POSITIVE_INFINITY
  const maxCell = opts.maxCellLength ?? 10_000
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const records: CsvRecord[] = []
  const errors: CsvParseError[] = []

  let line = 1
  let i = 0
  const n = src.length

  while (i < n) {
    const startLine = line
    const cells: string[] = []
    let cell = ''
    let quoted = false
    let atCellStart = true
    let afterQuote = false // just closed a quoted cell; only a separator or line end may follow
    let broken = false
    let endOfRecord = false

    while (i < n && !endOfRecord) {
      const ch = src[i]!
      if (quoted) {
        if (ch === '"') {
          if (src[i + 1] === '"') {
            cell += '"'
            i += 2
          } else {
            quoted = false
            afterQuote = true
            i += 1
          }
        } else {
          if (ch === '\n' || (ch === '\r' && src[i + 1] !== '\n')) line += 1
          cell += ch
          i += 1
        }
        continue
      }
      if (ch === ',') {
        cells.push(cell)
        cell = ''
        atCellStart = true
        afterQuote = false
        i += 1
        continue
      }
      if (ch === '\r' || ch === '\n') {
        i += ch === '\r' && src[i + 1] === '\n' ? 2 : 1
        line += 1
        endOfRecord = true
        continue
      }
      if (ch === '"') {
        if (atCellStart) {
          quoted = true
          atCellStart = false
          i += 1
          continue
        }
        if (!broken) errors.push({ line, record: records.length, message: 'A quote (") appears inside an unquoted value. Wrap the value in quotes and double any quotes inside it.' })
        broken = true
        cell += ch
        i += 1
        continue
      }
      if (afterQuote) {
        if (!broken) errors.push({ line, record: records.length, message: 'Unexpected text after a closing quote. Separate values with commas.' })
        broken = true
      }
      cell += ch
      atCellStart = false
      i += 1
    }

    if (quoted) {
      errors.push({ line: startLine, record: records.length, message: 'A quoted value is never closed (missing ").' })
      records.push({ line: startLine, cells: [...cells, cell], broken: true })
      break
    }
    cells.push(cell)
    // A record that is a single empty cell is a blank line.
    if (cells.length === 1 && cells[0] === '' && !afterQuote) continue
    if (cells.some((c) => c.length > maxCell)) {
      errors.push({ line: startLine, record: records.length, message: `A value is longer than ${maxCell} characters.` })
      broken = true
    }
    if (records.length >= maxRecords) {
      errors.push({ line: startLine, record: records.length, message: `Too many rows: at most ${maxRecords - 1} rows below the header.` })
      break
    }
    records.push({ line: startLine, cells, broken })
  }

  return { records, errors }
}
