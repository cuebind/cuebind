// Queue behaviour with a REAL ffmpeg process: completion, cancel, protection of existing files, shutdown, idle summary.
// Skipped automatically if ffmpeg is not available. Uses resources/bin/ffmpeg.exe, or set FFMPEG_PATH.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { notificationText, type BatchSummary } from '@shared/summary'
import type { Job } from '@shared/types'
import { JobQueue } from './queue'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function waitFor(cond: () => boolean, what: string, ms = 20_000): Promise<void> {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for: ${what}`)
    await sleep(40)
  }
}

// mpeg4 is built into every ffmpeg, so the test does not depend on libx264/libx265 being present.
const quick = (out: string) => ['-f', 'lavfi', '-i', 'testsrc=duration=1:size=160x90:rate=10', '-c:v', 'mpeg4', out]
// -re makes lavfi produce frames in real time, so this job reliably keeps running until it is cancelled.
const long = (out: string) => ['-re', '-f', 'lavfi', '-i', 'testsrc=duration=120:size=160x90:rate=10', '-c:v', 'mpeg4', out]

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cuebind queue '))
  const idles: BatchSummary[] = []
  const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {}, onIdle: (s) => idles.push(s) })
  const get = (id: string): Job => queue.list().find((j) => j.id === id)!
  return { dir, queue, idles, get, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

describe.skipIf(!existsSync(ffmpeg))('job queue (real ffmpeg)', () => {
  it('runs a job to completion and reports one idle summary', async () => {
    const t = setup()
    try {
      const out = join(t.dir, 'out folder', 'ü a.mkv') // new folder, space and unicode on purpose
      const job = t.queue.add({ title: 'quick', inputPaths: [], outputPath: out, args: quick(out), durationSec: 1 })
      await waitFor(() => t.get(job.id).status === 'done', 'job done')
      expect(t.get(job.id).outputSize).toBeGreaterThan(0)
      expect(existsSync(out)).toBe(true)
      await waitFor(() => t.idles.length === 1, 'idle callback')
      expect(t.idles[0]).toMatchObject({ done: 1, failed: 0, cancelled: 0, outputDirs: [join(t.dir, 'out folder')] })
    } finally { t.cleanup() }
  })

  it('keeps the wanted size on the job (Target file size) next to the real result, and has none otherwise', async () => {
    const t = setup()
    try {
      const out = join(t.dir, 'sized.mkv'), plain = join(t.dir, 'plain.mkv')
      const sized = t.queue.add({ title: 'sized', inputPaths: [], outputPath: out, args: quick(out), durationSec: 1, targetBytes: 25_000_000 })
      const other = t.queue.add({ title: 'plain', inputPaths: [], outputPath: plain, args: quick(plain), durationSec: 1 })
      expect(t.get(sized.id).targetBytes).toBe(25_000_000); expect('targetBytes' in t.get(other.id)).toBe(false)
      await waitFor(() => t.get(sized.id).status === 'done' && t.get(other.id).status === 'done', 'both done')
      expect(t.get(sized.id).targetBytes).toBe(25_000_000); expect(t.get(sized.id).outputSize).toBeGreaterThan(0)
    } finally { t.cleanup() }
  })

  it('cancel stops ffmpeg and leaves no partial file', async () => {
    const t = setup()
    try {
      const out = join(t.dir, 'partial.mkv')
      const job = t.queue.add({ title: 'long', inputPaths: [], outputPath: out, args: long(out), durationSec: 120 })
      await waitFor(() => t.get(job.id).progress.outTimeSec > 0, 'ffmpeg to start writing')
      expect(existsSync(out)).toBe(true) // there really is a partial file to clean up
      t.queue.cancel(job.id)
      await waitFor(() => t.get(job.id).status === 'cancelled', 'job cancelled')
      expect(existsSync(out)).toBe(false)
    } finally { t.cleanup() }
  })

  it('cancel clicked immediately (before ffmpeg starts) is still honoured', async () => {
    const t = setup()
    try {
      const out = join(t.dir, 'instant.mkv')
      const job = t.queue.add({ title: 'long', inputPaths: [], outputPath: out, args: long(out), durationSec: 120 })
      t.queue.cancel(job.id) // same tick: the job is "running" but still in its pre-flight checks
      await waitFor(() => t.get(job.id).status === 'cancelled', 'job cancelled')
      expect(existsSync(out)).toBe(false)
    } finally { t.cleanup() }
  })

  it('never overwrites an existing file, and leaves it untouched', async () => {
    const t = setup()
    try {
      const out = join(t.dir, 'precious.mkv')
      writeFileSync(out, 'my original data')
      const job = t.queue.add({ title: 'clash', inputPaths: [], outputPath: out, args: quick(out), durationSec: 1 })
      await waitFor(() => t.get(job.id).status === 'failed', 'job failed')
      expect(t.get(job.id).error).toMatch(/already exists/)
      expect(readFileSync(out, 'utf8')).toBe('my original data')
    } finally { t.cleanup() }
  })

  it('refuses to write over its own input', async () => {
    const t = setup()
    try {
      const file = join(t.dir, 'same.mkv')
      writeFileSync(file, 'original')
      const job = t.queue.add({ title: 'same', inputPaths: [file], outputPath: file, args: quick(file), durationSec: 1 })
      await waitFor(() => t.get(job.id).status === 'failed', 'job failed')
      expect(t.get(job.id).error).toMatch(/replace an original/)
      expect(readFileSync(file, 'utf8')).toBe('original')
    } finally { t.cleanup() }
  })

  it('fails with a friendly message and deletes the partial output when ffmpeg errors', async () => {
    const t = setup()
    try {
      const out = join(t.dir, 'bad.mkv')
      const missing = join(t.dir, 'does not exist.mkv')
      const job = t.queue.add({ title: 'bad', inputPaths: [missing], outputPath: out, args: ['-i', missing, '-c', 'copy', out], durationSec: null })
      await waitFor(() => t.get(job.id).status === 'failed', 'job failed')
      expect(t.get(job.id).error).toMatch(/could not be found/)
      expect(existsSync(out)).toBe(false)
      expect(t.queue.getLog(job.id).length).toBeGreaterThan(0) // raw output kept for the Details view
    } finally { t.cleanup() }
  })

  it('runs jobs one at a time and a queued job can be cancelled before it starts', async () => {
    const t = setup()
    try {
      const a = join(t.dir, 'a.mkv'), b = join(t.dir, 'b.mkv')
      const ja = t.queue.add({ title: 'a', inputPaths: [], outputPath: a, args: long(a), durationSec: 120 })
      const jb = t.queue.add({ title: 'b', inputPaths: [], outputPath: b, args: long(b), durationSec: 120 })
      await waitFor(() => t.get(ja.id).progress.outTimeSec > 0, 'a to start')
      expect(t.get(jb.id).status).toBe('queued')
      t.queue.cancel(jb.id)
      expect(t.get(jb.id).status).toBe('cancelled')
      t.queue.cancel(ja.id)
      await waitFor(() => t.get(ja.id).status === 'cancelled', 'a cancelled')
      await waitFor(() => t.idles.length === 1, 'idle callback')
      expect(t.idles[0]).toMatchObject({ done: 0, failed: 0, cancelled: 2 })
      expect(notificationText(t.idles[0]!)).toBeNull() // cancelling everything must not pop a notification
      expect(existsSync(b)).toBe(false)
    } finally { t.cleanup() }
  })

  it('shutdown waits for ffmpeg to exit, deletes the partial file and does not announce', async () => {
    const t = setup()
    try {
      const out = join(t.dir, 'quit.mkv')
      const job = t.queue.add({ title: 'long', inputPaths: [], outputPath: out, args: long(out), durationSec: 120 })
      await waitFor(() => t.get(job.id).progress.outTimeSec > 0, 'ffmpeg to start writing')
      await t.queue.shutdown()
      expect(t.get(job.id).status).toBe('cancelled')
      expect(existsSync(out)).toBe(false)
      expect(t.idles).toHaveLength(0)
      expect(t.queue.hasActive()).toBe(false)
    } finally { t.cleanup() }
  })
})
