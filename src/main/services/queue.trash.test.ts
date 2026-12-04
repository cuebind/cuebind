// "Move originals to the Recycle Bin": the queue only moves an original after every safety gate passes, never for a failed or cancelled
// job, and a Recycle Bin problem never fails the job. The Recycle Bin itself is faked here (it needs Windows); see docs/INSTALLER_TEST.md.
// The jobs are real ffmpeg runs, so this is skipped automatically when ffmpeg is not available.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KEPT, TRASHED } from '@shared/originals'
import type { Job, JobSpec, MediaInfo } from '@shared/types'
import { JobQueue } from './queue'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor(cond: () => boolean, what: string, ms = 20_000): Promise<void> {
  const start = Date.now()
  while (!cond()) { if (Date.now() - start > ms) throw new Error(`Timed out waiting for: ${what}`); await sleep(30) }
}
const quick = (out: string) => ['-f', 'lavfi', '-i', 'testsrc=duration=1:size=160x90:rate=10', '-c:v', 'mpeg4', out]
const long = (out: string) => ['-re', '-f', 'lavfi', '-i', 'testsrc=duration=120:size=160x90:rate=10', '-c:v', 'mpeg4', out]

const info = (o: Partial<MediaInfo> = {}): MediaInfo => ({
  path: '', container: 'matroska', durationSec: 1, sizeBytes: 1, bitrate: null,
  video: { codec: 'mpeg4', width: 160, height: 90, fps: 10 }, audio: [], subtitles: [], ...o
})

function setup(probe: (p: string) => Promise<MediaInfo> = async () => info(), trashImpl?: (p: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'cuebind trash '))
  const trashed: string[] = []
  let calls = 0
  const trashItem = async (p: string) => { calls++; if (trashImpl) await trashImpl(p); trashed.push(p) }
  const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {}, trashItem, probe, trashRetryMs: 0 })
  const get = (id: string): Job => queue.list().find((j) => j.id === id)!
  /** An "original" of the given size on disk, and a job that makes a new file next to it. */
  const original = (name: string, bytes: number) => { const p = join(dir, name); writeFileSync(p, Buffer.alloc(bytes, 1)); return p }
  const add = (extra: Partial<JobSpec> & { input: string; out?: string }) => {
    const out = extra.out ?? join(dir, 'out', `${Math.random().toString(36).slice(2)}.mkv`)
    const { input, out: _o, ...rest } = extra
    return queue.add({ title: 't', inputPaths: [input], outputPath: out, args: quick(out), durationSec: 1, trashOriginals: true, ...rest })
  }
  return { dir, queue, trashed, calls: () => calls, get, original, add, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}
const finished = (t: ReturnType<typeof setup>, id: string) => waitFor(() => t.get(id).status !== 'queued' && t.get(id).status !== 'running' && (t.get(id).status !== 'done' || t.get(id).originalStatus !== null), 'job finished')

describe.skipIf(!existsSync(ffmpeg))('move originals to the Recycle Bin (queue)', () => {
  it('moves the original after a successful job, and says so', async () => {
    const t = setup()
    try {
      const input = t.original('a.mkv', 1_000_000)
      const job = t.add({ input, requireSmaller: true })
      await finished(t, job.id)
      expect(t.get(job.id)).toMatchObject({ status: 'done', originalStatus: 'trashed', originalNote: TRASHED })
      expect(t.trashed).toEqual([input]) // only the job's own input
    } finally { t.cleanup() }
  })

  it('does nothing, and records nothing, when the option is off', async () => {
    const t = setup()
    try {
      const job = t.add({ input: t.original('a.mkv', 1000), trashOriginals: false })
      await waitFor(() => t.get(job.id).status === 'done', 'done')
      await sleep(50)
      expect(t.calls()).toBe(0)
      expect(t.get(job.id)).toMatchObject({ originalStatus: null, originalNote: null })
    } finally { t.cleanup() }
  })

  it('works with the real probe too (the new file has video and the expected length)', async () => {
    if (!existsSync(ffprobe)) return
    const dir = mkdtempSync(join(tmpdir(), 'cuebind trash real '))
    try {
      const trashed: string[] = []
      const queue = new JobQueue({ ffmpegPath: () => ffmpeg, ffprobePath: () => ffprobe, concurrency: () => 1, onChange: () => {}, trashItem: async (p) => { trashed.push(p) }, trashRetryMs: 0 })
      const input = join(dir, 'a.mkv'); writeFileSync(input, Buffer.alloc(1_000_000, 1))
      const out = join(dir, 'b.mkv')
      const job = queue.add({ title: 't', inputPaths: [input], outputPath: out, args: quick(out), durationSec: 1, trashOriginals: true, requireSmaller: true })
      await waitFor(() => queue.list().find((j) => j.id === job.id)!.originalStatus !== null, 'original handled')
      expect(trashed).toEqual([input])
      // and a wrong expected length keeps the original
      const input2 = join(dir, 'c.mkv'); writeFileSync(input2, Buffer.alloc(1_000_000, 1))
      const out2 = join(dir, 'd.mkv')
      const job2 = queue.add({ title: 't', inputPaths: [input2], outputPath: out2, args: quick(out2), durationSec: 30, trashOriginals: true })
      await waitFor(() => queue.list().find((j) => j.id === job2.id)!.originalStatus !== null, 'second handled')
      expect(queue.list().find((j) => j.id === job2.id)).toMatchObject({ status: 'done', originalStatus: 'kept', originalNote: KEPT.wrongLength })
      expect(trashed).toEqual([input])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('never moves the original of a failed job', async () => {
    const t = setup()
    try {
      const out = join(t.dir, 'bad.mkv')
      const job = t.add({ input: t.original('a.mkv', 1000), out, args: ['-i', join(t.dir, 'does-not-exist.mkv'), out] })
      await finished(t, job.id)
      expect(t.get(job.id).status).toBe('failed')
      expect(t.calls()).toBe(0)
      expect(t.get(job.id)).toMatchObject({ originalStatus: 'kept', originalNote: KEPT.notFinished })
    } finally { t.cleanup() }
  })

  it('never moves the original of a job that was cancelled, running or waiting', async () => {
    const t = setup()
    try {
      const out = join(t.dir, 'long.mkv')
      const running = t.add({ input: t.original('a.mkv', 1000), out, args: long(out) })
      const waiting = t.add({ input: t.original('b.mkv', 1000) })
      await waitFor(() => t.get(running.id).status === 'running', 'running')
      t.queue.cancel(waiting.id)
      t.queue.cancel(running.id)
      await waitFor(() => t.get(running.id).status === 'cancelled' && t.get(waiting.id).status === 'cancelled', 'both cancelled')
      expect(t.calls()).toBe(0)
      expect(t.get(running.id).originalStatus).toBe('kept')
      expect(t.get(waiting.id).originalStatus).toBe('kept')
    } finally { t.cleanup() }
  })

  it('Smaller file: keeps the original when the new file is larger or the same size', async () => {
    const t = setup()
    try {
      const tiny = t.original('tiny.mkv', 10) // the new file is bigger than 10 bytes
      const job = t.add({ input: tiny, requireSmaller: true })
      await finished(t, job.id)
      expect(t.get(job.id)).toMatchObject({ status: 'done', originalStatus: 'kept', originalNote: KEPT.notSmaller })
      expect(t.calls()).toBe(0)
    } finally { t.cleanup() }
  })

  it('Same quality: the size does not matter', async () => {
    const t = setup()
    try {
      const tiny = t.original('tiny.mkv', 10)
      const job = t.add({ input: tiny, requireSmaller: false })
      await finished(t, job.id)
      expect(t.get(job.id).originalStatus).toBe('trashed')
      expect(t.trashed).toEqual([tiny])
    } finally { t.cleanup() }
  })

  it('keeps an original on a network path (and never calls the Recycle Bin)', async () => {
    const t = setup()
    try {
      const job = t.add({ input: '\\\\nas\\media\\a.mkv' })
      await finished(t, job.id)
      expect(t.get(job.id)).toMatchObject({ status: 'done', originalStatus: 'kept', originalNote: KEPT.network })
      expect(t.calls()).toBe(0)
    } finally { t.cleanup() }
  })

  it('keeps the original when the output is the same path (the job itself refuses to run)', async () => {
    const t = setup()
    try {
      const input = t.original('same.mkv', 1000)
      const job = t.add({ input, out: input })
      await finished(t, job.id)
      expect(t.get(job.id).status).toBe('failed')
      expect(t.calls()).toBe(0)
      expect(existsSync(input)).toBe(true)
    } finally { t.cleanup() }
  })

  it('keeps the original when the new file fails the check (cannot be read, no video, wrong length)', async () => {
    const cases: [string, (p: string) => Promise<MediaInfo>, string][] = [
      ['unreadable', async () => { throw new Error('bad') }, KEPT.notChecked],
      ['no video', async () => info({ video: null }), KEPT.noVideo],
      ['wrong length', async () => info({ durationSec: 5 }), KEPT.wrongLength],
      ['unknown length', async () => info({ durationSec: null }), KEPT.notChecked]
    ]
    for (const [name, probe, note] of cases) {
      const t = setup(probe)
      try {
        const job = t.add({ input: t.original('a.mkv', 1_000_000), requireSmaller: true })
        await finished(t, job.id)
        expect(t.get(job.id), name).toMatchObject({ status: 'done', originalStatus: 'kept', originalNote: note })
        expect(t.calls(), name).toBe(0)
      } finally { t.cleanup() }
    }
  })

  it('a Recycle Bin error leaves the job done, retries once, and never deletes anything', async () => {
    let n = 0
    const t = setup(undefined, async () => { n++; throw new Error('EBUSY') })
    try {
      const input = t.original('a.mkv', 1_000_000)
      const job = t.add({ input })
      await finished(t, job.id)
      expect(t.get(job.id).status).toBe('done')
      expect(t.get(job.id).originalStatus).toBe('failed')
      expect(t.get(job.id).originalNote).toMatch(/could not be moved/)
      expect(n).toBe(2) // one try and one retry
      expect(existsSync(input)).toBe(true) // still there
    } finally { t.cleanup() }
  })

  it('a locked file that frees up on the retry is moved', async () => {
    let n = 0
    const t = setup(undefined, async () => { n++; if (n === 1) throw new Error('EBUSY') })
    try {
      const job = t.add({ input: t.original('a.mkv', 1_000_000) })
      await finished(t, job.id)
      expect(t.get(job.id)).toMatchObject({ status: 'done', originalStatus: 'trashed' })
      expect(n).toBe(2)
    } finally { t.cleanup() }
  })

  it('without a Recycle Bin function nothing is ever moved', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind trash none '))
    try {
      const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {} })
      const input = join(dir, 'a.mkv'); writeFileSync(input, 'x')
      const out = join(dir, 'o.mkv')
      const job = queue.add({ title: 't', inputPaths: [input], outputPath: out, args: quick(out), durationSec: 1, trashOriginals: true })
      await waitFor(() => queue.list().find((j) => j.id === job.id)!.originalStatus !== null, 'handled')
      expect(queue.list()[0]).toMatchObject({ status: 'done', originalStatus: 'kept' })
      expect(existsSync(input)).toBe(true)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('reports how many originals were moved in the idle summary', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind trash idle '))
    try {
      const idles: number[] = []
      const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {}, trashItem: async () => {}, probe: async () => info(), trashRetryMs: 0, onIdle: (s) => idles.push(s.originalsMoved) })
      for (const n of ['a', 'b']) {
        const input = join(dir, `${n}.mkv`); writeFileSync(input, Buffer.alloc(100_000, 1)); const out = join(dir, `${n}_o.mkv`)
        queue.add({ title: n, inputPaths: [input], outputPath: out, args: quick(out), durationSec: 1, trashOriginals: true, requireSmaller: true })
      }
      await waitFor(() => idles.length > 0, 'idle')
      expect(idles).toEqual([2])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
