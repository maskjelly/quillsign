import { inArray } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { StoredBlob } from '../../platform/storage/index'
import { files } from '../files/schema'
import { legalHoldsFor } from '../retention/service'
import { opsState } from './state'
import type { OrphanBlob, OrphanSweepReport } from './types'

// Orphan blob sweep (task #194). Removes stored blobs that no `files` row names: leftovers of crashes between
// storage.put and the DB insert, interrupted temp writes, or deletes whose blob removal failed.
// Safety rules, all of which must hold before a blob is deleted:
//   - its key is under a prefix whose every blob is tracked in `files` (MANAGED_PREFIXES); anything else, such as
//     ee branding logos (referenced from the branding table), is never touched;
//   - it is older than ORPHAN_SWEEP_GRACE_HOURS (by file mtime), so in-flight uploads and completion renders
//     (which hold their blobs up to the 10 minute completion lease before publishing rows) are safe;
//   - no files row names the key, including rows of purged files (retention owns those deletes);
//   - the envelope the key belongs to is not under legal hold; if holds cannot be read the run aborts.
// Dry run (ORPHAN_SWEEP_DRY_RUN=1, the default, or POST /api/admin/orphan-sweep {dryRun:true}) only logs.

/** Key prefixes owned by the files table, and whether the second key segment is an envelope id. */
const MANAGED_PREFIXES: Record<string, { envelopeScoped: boolean }> = {
  documents: { envelopeScoped: true },
  completed: { envelopeScoped: true },
  certificates: { envelopeScoped: true },
  signatures: { envelopeScoped: true },
  templates: { envelopeScoped: false },
}

const BATCH = 200
const REPORT_SAMPLE = 100
/** Max blobs deleted per run; the rest wait for the next run. */
const DELETE_LIMIT = 5000

export interface OrphanSweepOptions {
  dryRun?: boolean
}

/** Envelope id a managed key belongs to: `completed/env_x.pdf`, `completed/env_x/<attempt>.pdf`, `documents/env_x/…`. */
export function envelopeIdOfKey(key: string): string | null {
  const [prefix, second] = key.split('/')
  if (!prefix || !second || !MANAGED_PREFIXES[prefix]?.envelopeScoped) return null
  return second.split('.')[0] || null
}

function emptyReport(deps: Deps, dryRun: boolean, now: Date): OrphanSweepReport {
  return {
    dryRun,
    ranAt: now.toISOString(),
    graceHours: deps.config.orphanSweepGraceHours,
    supported: true,
    scanned: 0,
    orphanCount: 0,
    orphanBytes: 0,
    orphans: [],
    deleted: 0,
    skipped: { young: 0, referenced: 0, legalHold: 0, unmanaged: 0 },
    aborted: null,
    errors: [],
  }
}

export async function sweepOrphanBlobs(deps: Deps, opts: OrphanSweepOptions = {}): Promise<OrphanSweepReport> {
  const now = deps.clock()
  const dryRun = opts.dryRun ?? deps.config.orphanSweepDryRun
  const report = emptyReport(deps, dryRun, now)
  const log = deps.log.child({ job: 'orphan-sweep', dryRun })

  if (!deps.storage.list) {
    report.supported = false
    log.warn('orphan sweep skipped: storage adapter cannot list blobs', { event: 'ops.orphan_sweep' })
    opsState(deps).lastSweep = report
    return report
  }

  const graceCutoff = now.getTime() - deps.config.orphanSweepGraceHours * 3_600_000
  let batch: StoredBlob[] = []

  const flush = async (): Promise<void> => {
    const blobs = batch
    batch = []
    if (!blobs.length || report.aborted) return
    const referenced = new Set(
      (await deps.db.select({ key: files.storageKey }).from(files).where(inArray(files.storageKey, blobs.map((b) => b.key)))).map((r) => r.key),
    )
    const unreferenced = blobs.filter((b) => !referenced.has(b.key))
    report.skipped.referenced += blobs.length - unreferenced.length
    if (!unreferenced.length) return

    const envelopeIds = [...new Set(unreferenced.map((b) => envelopeIdOfKey(b.key)).filter((id): id is string => id !== null))]
    let held: Map<string, unknown>
    try {
      held = envelopeIds.length ? await legalHoldsFor(deps, deps.db, envelopeIds) : new Map()
    } catch (err) {
      report.aborted = 'Legal holds could not be read, so nothing more was deleted.'
      log.error('orphan sweep aborted: legal hold lookup failed', { event: 'ops.orphan_sweep', err })
      return
    }

    for (const blob of unreferenced) {
      const envelopeId = envelopeIdOfKey(blob.key)
      if (envelopeId && held.has(envelopeId)) {
        report.skipped.legalHold++
        continue
      }
      if (report.orphanCount >= DELETE_LIMIT) return
      report.orphanCount++
      report.orphanBytes += blob.sizeBytes
      const entry: OrphanBlob = { key: blob.key, sizeBytes: blob.sizeBytes, modifiedAt: blob.modifiedAt.toISOString() }
      if (report.orphans.length < REPORT_SAMPLE) report.orphans.push(entry)
      if (dryRun) {
        log.info('orphan blob (dry run, kept)', { event: 'ops.orphan_blob', ...entry, envelopeId })
        continue
      }
      try {
        await deps.storage.delete(blob.key)
        report.deleted++
        log.info('orphan blob deleted', { event: 'ops.orphan_blob', ...entry, envelopeId })
      } catch (err) {
        report.errors.push({ key: blob.key, message: err instanceof Error ? err.message : String(err) })
        log.warn('orphan blob delete failed', { event: 'ops.orphan_blob', key: blob.key, err })
      }
    }
  }

  try {
    for await (const blob of deps.storage.list()) {
      if (report.aborted || report.orphanCount >= DELETE_LIMIT) break
      report.scanned++
      const prefix = blob.key.split('/')[0]!
      if (!MANAGED_PREFIXES[prefix]) {
        report.skipped.unmanaged++
        continue
      }
      if (blob.modifiedAt.getTime() > graceCutoff) {
        report.skipped.young++
        continue
      }
      batch.push(blob)
      if (batch.length >= BATCH) await flush()
    }
    await flush()
  } catch (err) {
    report.aborted = `Sweep failed: ${err instanceof Error ? err.message : String(err)}`
    log.error('orphan sweep failed', { event: 'ops.orphan_sweep', err })
  }

  log.info('orphan sweep finished', {
    event: 'ops.orphan_sweep',
    scanned: report.scanned,
    orphanCount: report.orphanCount,
    orphanBytes: report.orphanBytes,
    deleted: report.deleted,
    skipped: report.skipped,
    errors: report.errors.length,
    aborted: report.aborted,
  })
  opsState(deps).lastSweep = report
  return report
}
