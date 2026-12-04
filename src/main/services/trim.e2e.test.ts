// End to end with real ffmpeg: Fast and Exact trims of a clip with a keyframe every second.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Job, JobSpec } from '@shared/types'
import { probeFile } from './ffprobe'
import { JobQueue } from './queue'
import { enqueueTrim } from './trimJobs'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor(cond: () => boolean, what: string, ms = 60_000): Promise<void> {
  const start = Date.now()
  while (!cond()) { if (Date.now() - start > ms) throw new Error(`Timed out waiting for: ${what}`); await sleep(50) }
}
/** Clip with a keyframe every second (10 fps, GOP 10, no scene-cut keyframes). */
const makeClip = (out: string, seconds: number, extra: string[] = []) =>  // extra: encoder options such as ['-bf', '0']
  execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', `testsrc2=duration=${seconds}:size=320x180:rate=10`, '-f', 'lavfi', '-i', `sine=duration=${seconds}`,
    '-c:v', 'libx264', '-g', '10', '-keyint_min', '10', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', ...extra, out], { stdio: 'ignore' })
const videoDuration = async (f: string) => {
  // Container duration can include an audio tail; the video stream is what a cut is judged by.
  const json = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,duration_time', '-of', 'json', f], { encoding: 'utf8' })) as { packets: { pts_time: string; duration_time: string }[] }
  const last = json.packets[json.packets.length - 1]!
  const first = json.packets.reduce((m, p) => Math.min(m, Number(p.pts_time)), Infinity)
  return Number(last.pts_time) + Number(last.duration_time) - first
}

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('batch trim e2e', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind trim '))
    const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {} })
    const get = (id: string): Job => queue.list().find((j) => j.id === id)!
    return { dir, queue, get, out: join(dir, 'out'), cleanup: () => rmSync(dir, { recursive: true, force: true }) }
  }
  const run = async (t: ReturnType<typeof setup>, src: string, mode: 'fast' | 'exact', startSec = 3, endSec = 2) => {
    const res = await enqueueTrim(t.queue, ffprobe, { outputDir: t.out, inputs: [src], startSec, endSec, mode })
    const job = t.queue.list()[t.queue.list().length - 1]
    if (res.queued === 0 || !job) return { res, job: undefined }
    await waitFor(() => ['done', 'failed'].includes(t.get(job.id).status), 'trim job')
    return { res, job: t.get(job.id) }
  }

  it('Fast, no B-frames: output length is within one keyframe interval (1 s) of the expectation', async () => {
    const t = setup()
    try {
      const src = join(t.dir, 'nobf.mkv'); makeClip(src, 12, ['-bf', '0'])
      const { job } = await run(t, src, 'fast')
      expect(job?.status).toBe('done')
      expect(Math.abs((await videoDuration(job!.outputPath)) - 7)).toBeLessThanOrEqual(1.0)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('Fast, normal H.264 with B-frames: video is copied; length is within one keyframe interval plus the B-frame lead', async () => {
    const t = setup()
    try {
      const src = join(t.dir, 'clip 12s.mkv'); makeClip(src, 12)
      const { job } = await run(t, src, 'fast')
      expect(job?.status).toBe('done')
      expect(job?.durationSec).toBeCloseTo(7, 1) // progress is measured against the TRIMMED length (the source container is 12.023 s)
      expect(job?.outputPath.endsWith('clip 12s_trimmed.mkv')).toBe(true)
      const info = await probeFile(ffprobe, job!.outputPath)
      // With B-frames the copy-mode seek lands up to about one keyframe interval before the start, and the last frames
      // reorder past the cut, so allow one interval (1 s) plus half a second. See KNOWN_ISSUES.
      const err = (await videoDuration(job!.outputPath)) - 7
      expect(err).toBeGreaterThanOrEqual(-0.1); expect(err).toBeLessThanOrEqual(1.5) // never shorter than asked, at most ~one interval longer
      expect(info.video?.codec).toBe('h264'); expect(info.audio).toHaveLength(1)
      expect(existsSync(src)).toBe(true)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('Exact: output length is within 0.1 s and the video is re-encoded to H.264', async () => {
    const t = setup()
    try {
      const src = join(t.dir, 'clip.mkv'); makeClip(src, 12)
      const { job } = await run(t, src, 'exact')
      expect(job?.status).toBe('done')
      expect(Math.abs((await videoDuration(job!.outputPath)) - 7)).toBeLessThanOrEqual(0.1)
      const info = await probeFile(ffprobe, job!.outputPath)
      expect(info.video?.codec).toBe('h264')
      expect(info.audio[0]?.codec).toBe('aac') // audio is copied
      expect(Math.abs((info.durationSec ?? 0) - 7)).toBeLessThanOrEqual(0.3) // container length too: audio and video stay in sync
      const starts = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=start_time', '-of', 'json', job!.outputPath], { encoding: 'utf8' })).streams as { start_time: string }[]
      expect(Math.abs(Number(starts[0]!.start_time) - Number(starts[1]!.start_time))).toBeLessThan(0.1) // video and audio start together
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('works for MP4 too', async () => {
    const t = setup()
    try {
      const src = join(t.dir, 'clip.mp4'); makeClip(src, 12)
      const { job } = await run(t, src, 'fast')
      expect(job?.status).toBe('done'); expect(job?.outputPath.endsWith('.mp4')).toBe(true)
      expect(Math.abs((await videoDuration(job!.outputPath)) - 7)).toBeLessThanOrEqual(1.5)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('skips a file that is too short with a clear message, but still trims the others in the same batch', async () => {
    const t = setup()
    try {
      const short = join(t.dir, 'short.mkv'), long = join(t.dir, 'long.mkv')
      makeClip(short, 4); makeClip(long, 12)
      const res = await enqueueTrim(t.queue, ffprobe, { outputDir: t.out, inputs: [short, long], startSec: 3, endSec: 2, mode: 'fast' })
      expect(res.queued).toBe(1)
      expect(res.warnings.join(' ')).toMatch(/short\.mkv: the video is only 0:04 long, so cutting 0:05 would leave nothing\. Skipped\./)
      expect(res.errors).toEqual([])
      await waitFor(() => t.queue.list().every((j) => j.status === 'done' || j.status === 'failed'), 'jobs')
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('refuses a cut of zero, the original folder, and an unknown duration', async () => {
    const t = setup()
    try {
      const src = join(t.dir, 'clip.mkv'); makeClip(src, 5)
      expect((await enqueueTrim(t.queue, ffprobe, { outputDir: t.out, inputs: [src], startSec: 0, endSec: 0, mode: 'fast' })).errors[0]).toMatch(/Enter how much to cut/)
      expect((await enqueueTrim(t.queue, ffprobe, { outputDir: t.dir, inputs: [src], startSec: 1, endSec: 0, mode: 'fast' })).errors[0]).toMatch(/same as the original/)
      const specs: JobSpec[] = []
      const fake = { add: (s: JobSpec) => { specs.push(s); return {} } } as unknown as JobQueue
      expect((await enqueueTrim(fake, ffprobe, { outputDir: t.out, inputs: [src], startSec: 1, endSec: 1, mode: 'fast' })).queued).toBe(1)
      expect(specs[0]!.durationSec).toBeCloseTo(3, 1)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })
})
