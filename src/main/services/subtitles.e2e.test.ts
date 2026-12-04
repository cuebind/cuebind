// End to end with real ffmpeg: the encoding fix and timing change reach the burn-in and soft-track jobs, originals stay untouched,
// and the temp copies are gone when the jobs end. Skipped automatically if the binaries are not available.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Job, MergePlan } from '@shared/types'
import { probeFile } from './ffprobe'
import { JobQueue } from './queue'
import { enqueueMerge } from './subtitleJobs'
import { tempRoot } from './tempFiles'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor(cond: () => boolean, what: string, ms = 60_000): Promise<void> {
  const start = Date.now()
  while (!cond()) { if (Date.now() - start > ms) throw new Error(`Timed out waiting for: ${what}`); await sleep(50) }
}
const frameHash = (file: string, at = '1') => execFileSync(ffmpeg, ['-v', 'error', '-ss', at, '-i', file, '-frames:v', '1', '-f', 'md5', '-'], { encoding: 'utf8' }).trim()

// "café señor ñandú" in windows-1252: accented bytes that are NOT valid UTF-8
const SRT_1252 = Buffer.from('1\r\n00:00:00,000 --> 00:00:03,000\r\ncaf\u00e9 se\u00f1or \u00f1and\u00fa\r\n', 'latin1')

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('subtitle preparation through real jobs', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind subprep '))
    const root = tempRoot(dir)
    const video = join(dir, 'v.mkv')
    execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x180:rate=10', '-f', 'lavfi', '-i', 'sine=duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video], { stdio: 'ignore' })
    const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {}, tempRoot: root })
    const get = (id: string): Job => queue.list().find((j) => j.id === id)!
    const ids = () => queue.list().map((j) => j.id)
    return { dir, root, video, queue, get, ids, out: join(dir, 'out'), cleanup: () => rmSync(dir, { recursive: true, force: true }) }
  }
  const tempLeft = (root: string) => (existsSync(root) ? readdirSync(root) : [])

  it('burns a windows-1252 subtitle with accents: job succeeds, original is byte-identical, temp file is gone', async () => {
    const t = setup()
    try {
      const sub = join(t.dir, 'v.es.srt'); writeFileSync(sub, SRT_1252)
      const before = readFileSync(sub)
      const plan: MergePlan = { mode: 'burn', format: 'mkv', outputDir: t.out, items: [{ video: t.video, subs: [{ path: sub, language: 'spa', isDefault: true }] }] }
      const res = await enqueueMerge(t.queue, ffprobe, plan, undefined, { tempRoot: t.root })
      expect(res.errors).toEqual([])
      expect(res.queued).toBe(1)
      expect(tempLeft(t.root)).toHaveLength(1) // the UTF-8 copy exists while the job is queued/running
      const id = t.ids()[0]!
      await waitFor(() => t.get(id).status === 'done' || t.get(id).status === 'failed', 'job to finish')
      expect(t.get(id).status).toBe('done')
      expect(t.get(id).error).toBeNull()
      expect(readFileSync(sub).equals(before)).toBe(true) // original untouched
      await waitFor(() => tempLeft(t.root).length === 0, 'temp copy removed')
      // The text really was drawn: the burned frame differs from the untouched source frame.
      expect(frameHash(t.get(id).outputPath, '1')).not.toBe(frameHash(t.video, '1'))
      expect((await probeFile(ffprobe, t.get(id).outputPath)).video?.codec).toBe('h264')
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('soft track from a windows-1252 file with a timing shift: the track holds correct UTF-8 text at the new time', async () => {
    const t = setup()
    try {
      const sub = join(t.dir, 'v.es.srt'); writeFileSync(sub, SRT_1252)
      const before = readFileSync(sub)
      const plan: MergePlan = { mode: 'soft', format: 'mkv', outputDir: t.out, items: [{ video: t.video, subs: [{ path: sub, language: 'spa', isDefault: true, fix: { encoding: 'auto', offsetMs: 1000, speedFactor: 1 } }] }] }
      const res = await enqueueMerge(t.queue, ffprobe, plan, undefined, { tempRoot: t.root })
      expect(res.queued).toBe(1)
      const id = t.ids()[0]!
      await waitFor(() => t.get(id).status === 'done' || t.get(id).status === 'failed', 'job to finish')
      expect(t.get(id).status).toBe('done')
      const extracted = join(t.dir, 'extracted.srt')
      execFileSync(ffmpeg, ['-y', '-v', 'error', '-i', t.get(id).outputPath, '-map', '0:s:0', extracted])
      const text = readFileSync(extracted, 'utf8')
      expect(text).toContain('café señor ñandú')
      expect(text).toContain('00:00:01,000 --> 00:00:04,000')
      expect(readFileSync(sub).equals(before)).toBe(true)
      await waitFor(() => tempLeft(t.root).length === 0, 'temp copy removed')
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('a UTF-8 subtitle creates no temp file at all', async () => {
    const t = setup()
    try {
      const sub = join(t.dir, 'v.en.srt'); writeFileSync(sub, '1\n00:00:00,000 --> 00:00:02,000\nplain\n')
      const res = await enqueueMerge(t.queue, ffprobe, { mode: 'burn', format: 'mkv', outputDir: t.out, items: [{ video: t.video, subs: [{ path: sub, language: 'eng', isDefault: true }] }] }, undefined, { tempRoot: t.root })
      expect(res.queued).toBe(1)
      expect(tempLeft(t.root)).toEqual([])
      const id = t.ids()[0]!
      await waitFor(() => t.get(id).status === 'done' || t.get(id).status === 'failed', 'job to finish')
      expect(t.get(id).status).toBe('done')
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('cancelling a burn job also removes its temp copy', async () => {
    const t = setup()
    try {
      const sub = join(t.dir, 'v.es.srt'); writeFileSync(sub, SRT_1252)
      await enqueueMerge(t.queue, ffprobe, { mode: 'burn', format: 'mkv', outputDir: t.out, items: [{ video: t.video, subs: [{ path: sub, language: 'spa', isDefault: true }] }] }, undefined, { tempRoot: t.root })
      const id = t.ids()[0]!
      t.queue.cancel(id)
      await waitFor(() => t.get(id).status === 'cancelled' || t.get(id).status === 'done', 'job to stop')
      await waitFor(() => tempLeft(t.root).length === 0, 'temp copy removed')
    } finally { await t.queue.shutdown(); t.cleanup() }
  })
})
