import { describe, expect, it } from 'vitest'
import { BULK_HASH_CONCURRENCY, bulkHashLimiter, createAdmission, createLimiter, hashPasswordBulk, verifyPassword } from './crypto'

// Bulk hashing admission (task #232): imports share one small limiter so scrypt work cannot fill the libuv pool.

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('createLimiter', () => {
  it('runs at most `max` tasks at once, in FIFO order, and frees a slot when a task fails', async () => {
    const limiter = createLimiter(2)
    let running = 0
    let peak = 0
    const order: number[] = []
    const gates: (() => void)[] = []
    const task = (i: number, fail = false) =>
      limiter.run(async () => {
        running++
        peak = Math.max(peak, running)
        order.push(i)
        await new Promise<void>((r) => gates.push(r))
        running--
        if (fail) throw new Error(`task ${i}`)
        return i
      })
    const results = [task(0, true), task(1), task(2), task(3), task(4)].map((p) => p.then((v) => v, (e: Error) => e.message))
    await tick()
    expect(limiter.active).toBe(2)
    expect(limiter.waiting).toBe(3)
    expect(order).toEqual([0, 1])
    while (gates.length) {
      gates.shift()!()
      await tick()
    }
    expect(await Promise.all(results)).toEqual(['task 0', 1, 2, 3, 4])
    expect(order).toEqual([0, 1, 2, 3, 4])
    expect(peak).toBe(2)
    expect(limiter.active).toBe(0)
  })

  it('rejects a non-positive limit', () => {
    expect(() => createLimiter(0)).toThrow()
  })
})

describe('hashPasswordBulk', () => {
  it('never runs more than BULK_HASH_CONCURRENCY scrypt hashes at once across callers, and the hashes verify', async () => {
    let peak = 0
    const watch = setInterval(() => (peak = Math.max(peak, bulkHashLimiter.active)), 1)
    const hashes = await Promise.all(['a1', 'b2', 'c3', 'd4', 'e5'].map((c) => hashPasswordBulk(c)))
    clearInterval(watch)
    expect(BULK_HASH_CONCURRENCY).toBeLessThanOrEqual(2)
    expect(peak).toBeLessThanOrEqual(BULK_HASH_CONCURRENCY)
    expect(bulkHashLimiter.active).toBe(0)
    expect(await verifyPassword('c3', hashes[2]!)).toBe(true)
  })
})

describe('createAdmission (task #246)', () => {
  it('bounds holders per key and globally, and frees a slot once on release', () => {
    const adm = createAdmission({ global: 3, perKey: 2 })
    const a1 = adm.tryAcquire('a')!
    const a2 = adm.tryAcquire('a')!
    expect(adm.tryAcquire('a')).toBeNull() // per-key bound
    const b1 = adm.tryAcquire('b')!
    expect(adm.tryAcquire('c')).toBeNull() // global bound
    expect(adm.total).toBe(3)
    a1()
    a1() // double release is a no-op
    expect(adm.total).toBe(2)
    expect(adm.countFor('a')).toBe(1)
    expect(adm.tryAcquire('c')).not.toBeNull()
    a2()
    b1()
    expect(adm.countFor('a')).toBe(0)
    expect(() => createAdmission({ global: 0, perKey: 1 })).toThrow()
  })
})
