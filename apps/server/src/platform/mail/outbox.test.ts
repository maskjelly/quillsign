import { chmod, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOutboxMailer, readOutbox } from './outbox'

// Task #97: outbox files carry live bearer links, so they must not inherit a permissive umask.

const posix = process.platform !== 'win32'

describe.runIf(posix)('outbox permissions', () => {
  let dataDir: string
  let oldUmask: number
  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'quillsign-outbox-'))
    oldUmask = process.umask(0o000) // worst case: world-writable defaults
  })
  afterEach(async () => {
    process.umask(oldUmask)
    await rm(dataDir, { recursive: true, force: true })
  })

  const send = () =>
    createOutboxMailer(dataDir, 'Quillsign <no-reply@localhost>').send({
      to: 'dana@example.com',
      subject: 'Please sign',
      html: '<a href="http://localhost/sign/token">Sign</a>',
      text: 'http://localhost/sign/token',
      meta: { kind: 'sign_request', links: { sign: 'http://localhost/sign/token' } },
    })

  it('creates the directory 0700 and every file 0600', async () => {
    await send()
    const dir = path.join(dataDir, 'outbox')
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    const files = await readdir(dir)
    expect(files).toHaveLength(2)
    for (const f of files) expect((await stat(path.join(dir, f))).mode & 0o777).toBe(0o600)
    expect(await readOutbox(dataDir)).toHaveLength(1)
  })

  it('tightens an existing outbox left world-readable by an earlier version', async () => {
    const dir = path.join(dataDir, 'outbox')
    await mkdir(dir)
    await chmod(dir, 0o755)
    await send()
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
  })
})
