// The queue deletes a job's temp files however the job ends, and never anything outside Cuebind's temp folder.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Job } from '@shared/types'
import { JobQueue } from './queue'
import { createTempFile, tempRoot } from './tempFiles'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor(cond: () => boolean, what: string, ms = 20_000): Promise<void> {
  const start = Date.now()
  while (!cond()) { if (Date.now() - start > ms) throw new Error(`Timed out waiting for: ${what}`); await sleep(40) }
}
const quick = (out: string) => ['-f', 'lavfi', '-i', 'testsrc=duration=1:size=160x90:rate=10', '-c:v', 'mpeg4', out]
const long = (out: string) => ['-re', '-f', 'lavfi', '-i', 'testsrc=duration=120:size=160x90:rate=10', '-c:v', 'mpeg4', out]

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cuebind qclean '))
  const root = tempRoot(dir)
  const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {}, tempRoot: root })
  const get = (id: string): Job => queue.list().find((j) => j.id === id)!
  return { dir, root, queue, get, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

describe.skipIf(!existsSync(ffmpeg))('queue temp-file cleanup', () => {
  it('deletes temp files when the job is done', async () => {
    const t = setup()
    try {
      const tmp = await createTempFile('.srt', 'x', t.root)
      const out = join(t.dir, 'o.mkv')
      const job = t.queue.add({ title: 'q', inputPaths: [], outputPath: out, args: quick(out), durationSec: 1, cleanupPaths: [tmp] })
      await waitFor(() => t.get(job.id).status === 'done', 'done')
      await waitFor(() => !existsSync(tmp), 'temp file removed')
    } finally { t.cleanup() }
  })

  it('deletes temp files when the job fails (output already exists)', async () => {
    const t = setup()
    try {
      const tmp = await createTempFile('.srt', 'x', t.root)
      const out = join(t.dir, 'exists.mkv'); writeFileSync(out, 'mine')
      const job = t.queue.add({ title: 'q', inputPaths: [], outputPath: out, args: quick(out), durationSec: 1, cleanupPaths: [tmp] })
      await waitFor(() => t.get(job.id).status === 'failed', 'failed')
      await waitFor(() => !existsSync(tmp), 'temp file removed')
      expect(existsSync(out)).toBe(true) // the existing file is untouched
    } finally { t.cleanup() }
  })

  it('deletes temp files when a running job is cancelled', async () => {
    const t = setup()
    try {
      const tmp = await createTempFile('.srt', 'x', t.root)
      const out = join(t.dir, 'long.mkv')
      const job = t.queue.add({ title: 'q', inputPaths: [], outputPath: out, args: long(out), durationSec: 120, cleanupPaths: [tmp] })
      await waitFor(() => t.get(job.id).progress.outTimeSec > 0, 'running')
      expect(existsSync(tmp)).toBe(true) // still needed while the job runs
      t.queue.cancel(job.id)
      await waitFor(() => t.get(job.id).status === 'cancelled', 'cancelled')
      await waitFor(() => !existsSync(tmp), 'temp file removed')
    } finally { t.cleanup() }
  })

  it('deletes temp files of queued jobs on shutdown, and waits for it', async () => {
    const t = setup()
    try {
      const tmpRunning = await createTempFile('.srt', 'x', t.root), tmpQueued = await createTempFile('.srt', 'y', t.root)
      const a = join(t.dir, 'a.mkv'), b = join(t.dir, 'b.mkv')
      const first = t.queue.add({ title: 'a', inputPaths: [], outputPath: a, args: long(a), durationSec: 120, cleanupPaths: [tmpRunning] })
      t.queue.add({ title: 'b', inputPaths: [], outputPath: b, args: quick(b), durationSec: 1, cleanupPaths: [tmpQueued] })
      await waitFor(() => t.get(first.id).progress.outTimeSec > 0, 'first running')
      await t.queue.shutdown()
      expect(existsSync(tmpRunning)).toBe(false)
      expect(existsSync(tmpQueued)).toBe(false)
    } finally { t.cleanup() }
  })

  it('never deletes a path outside the Cuebind temp folder', async () => {
    const t = setup()
    try {
      const original = join(t.dir, 'original.srt'); writeFileSync(original, 'precious')
      const out = join(t.dir, 'o.mkv')
      const job = t.queue.add({ title: 'q', inputPaths: [], outputPath: out, args: quick(out), durationSec: 1, cleanupPaths: [original] })
      await waitFor(() => t.get(job.id).status === 'done', 'done')
      await sleep(150)
      expect(existsSync(original)).toBe(true)
    } finally { t.cleanup() }
  })
})
