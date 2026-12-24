import { FileSpreadsheet, X } from 'lucide-react'
import { Card, Dropzone, IconButton, Spinner } from './community'

/** Server limits (decision commercial:bulk-send-api). */
export const MAX_CSV_BYTES = 2 * 1024 * 1024
export const MAX_CSV_ROWS = 500

const sizeLabel = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

/** Client-side checks before the upload; the server re-checks everything. */
export function checkCsvFile(file: File): string | null {
  if (!/\.(csv|txt)$/i.test(file.name) && !/csv|text\/plain/.test(file.type)) return 'Choose a .csv file. In Excel or Numbers, export as “CSV UTF-8”.'
  if (file.size === 0) return 'That file is empty.'
  if (file.size > MAX_CSV_BYTES) return 'The CSV file can be at most 2 MB.'
  return null
}

export interface UploadStepProps {
  disabled: boolean
  file: File | null
  error: string | null
  checking: boolean
  onFile: (file: File) => void
  onClear: () => void
}

/** Step 2: the filled-in CSV. Validation runs as soon as a file is chosen. */
export function UploadStep({ disabled, file, error, checking, onFile, onClear }: UploadStepProps) {
  return (
    <Card
      title="2. Upload the filled-in CSV"
      description={`One row per envelope, up to ${MAX_CSV_ROWS} rows. Save as CSV UTF-8.`}
      className="qs-bulk__step"
    >
      {file && (
        <div className="qs-bulk__file">
          <FileSpreadsheet size={20} aria-hidden className="qs-bulk__file-icon" />
          <div className="qs-bulk__file-text">
            <span className="qs-bulk__file-name">{file.name}</span>
            <span className="qs-bulk__muted">{sizeLabel(file.size)}</span>
          </div>
          {checking ? (
            <span className="qs-bulk__checking">
              <Spinner size={14} /> Checking rows…
            </span>
          ) : (
            <IconButton label="Remove file" onClick={onClear}>
              <X size={16} aria-hidden />
            </IconButton>
          )}
        </div>
      )}
      <Dropzone
        variant={file ? 'compact' : 'panel'}
        accept=".csv,text/csv"
        icon={<FileSpreadsheet size={file ? 20 : 28} />}
        title={file ? 'Upload a corrected file' : 'Drop your CSV here'}
        hint={disabled ? 'Choose a template first' : 'or click to choose a file'}
        disabled={disabled}
        error={error ?? undefined}
        onFiles={(files) => files[0] && onFile(files[0])}
      />
    </Card>
  )
}
