// End to end with real ffmpeg: strips tracks from a generated file and verifies the result with ffprobe.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Job } from '@shared/types'
import { probeFile } from './ffprobe'
import { JobQueue } from './queue'
import { enqueueTracks } from './tracksJobs'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor(cond: () => boolean, what: string, ms = 60_000): Promise<void> {
  const start = Date.now()
  while (!cond()) { if (Date.now() - start > ms) throw new Error(`Timed out waiting for: ${what}`); await sleep(50) }
}
const videoHash = (f: string) => execFileSync(ffmpeg, ['-v', 'error', '-i', f, '-map', '0:v:0', '-c', 'copy', '-f', 'md5', '-'], { encoding: 'utf8' }).trim()
const flags = (f: string, kind: 'a' | 's') => JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-select_streams', kind, '-show_entries', 'stream=index:stream_tags=language:stream_disposition=default', '-of', 'json', f], { encoding: 'utf8' })).streams as { tags?: { language?: string }; disposition: { default: number } }[]

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('track stripper e2e', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind tracks '))
    const src = join(dir, 'Show S01E01.mkv')
    writeFileSync(join(dir, 'en.srt'), '1\n00:00:00,000 --> 00:00:01,500\nEnglish\n')
    writeFileSync(join(dir, 'es.srt'), '1\n00:00:00,000 --> 00:00:01,500\nEspañol\n')
    execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x180:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=3',
      '-i', join(dir, 'en.srt'), '-i', join(dir, 'es.srt'),
      '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3', '-map', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-c:s', 'srt',
      '-metadata:s:a:0', 'language=jpn', '-metadata:s:a:1', 'language=eng', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=spa',
      '-disposition:a:0', 'default', '-disposition:a:1', '0', '-disposition:s:0', '0', '-disposition:s:1', 'default', src], { stdio: 'ignore' })
    const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {} })
    const get = (id: string): Job => queue.list().find((j) => j.id === id)!
    return { dir, src, queue, get, out: join(dir, 'out'), cleanup: () => rmSync(dir, { recursive: true, force: true }) }
  }

  it('keeps one audio and one subtitle track, does not re-encode the video, and sets the default flags', async () => {
    const t = setup()
    try {
      const res = await enqueueTracks(t.queue, ffprobe, { outputDir: t.out, inputs: [t.src], keepAudio: ['eng'], keepSubs: ['eng'], preferredAudio: 'eng', preferredSub: 'eng' })
      expect(res.errors).toEqual([]); expect(res.queued).toBe(1)
      const id = t.queue.list()[0]!.id
      await waitFor(() => ['done', 'failed'].includes(t.get(id).status), 'job')
      expect(t.get(id).status).toBe('done')
      const out = t.get(id).outputPath
      expect(out.endsWith('Show S01E01_tracks.mkv')).toBe(true)
      expect(t.get(id).outputSize).toBeGreaterThan(0)
      const info = await probeFile(ffprobe, out)
      expect(info.audio.map((a) => a.language)).toEqual(['eng'])
      expect(info.subtitles.map((s) => s.language)).toEqual(['eng'])
      expect(info.video?.codec).toBe('h264')
      expect(videoHash(out)).toBe(videoHash(t.src)) // identical video packets: copied, not re-encoded
      expect(flags(out, 'a').map((s) => s.disposition.default)).toEqual([1]) // flag moved to the kept English track
      expect(flags(out, 's').map((s) => s.disposition.default)).toEqual([1])
      expect(existsSync(t.src)).toBe(true)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('keeps both languages but moves the default flag; the other track loses it', async () => {
    const t = setup()
    try {
      await enqueueTracks(t.queue, ffprobe, { outputDir: t.out, inputs: [t.src], keepAudio: ['eng', 'jpn'], keepSubs: ['eng', 'spa'], preferredAudio: 'eng', preferredSub: 'eng' })
      const id = t.queue.list()[0]!.id
      await waitFor(() => ['done', 'failed'].includes(t.get(id).status), 'job')
      expect(t.get(id).status).toBe('done')
      expect(flags(t.get(id).outputPath, 'a').map((s) => [s.tags?.language, s.disposition.default])).toEqual([['jpn', 0], ['eng', 1]])
      expect(flags(t.get(id).outputPath, 's').map((s) => [s.tags?.language, s.disposition.default])).toEqual([['eng', 1], ['spa', 0]])
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('never produces a file without audio: keeping only a language the file lacks keeps its default audio and warns', async () => {
    const t = setup()
    try {
      const res = await enqueueTracks(t.queue, ffprobe, { outputDir: t.out, inputs: [t.src], keepAudio: ['fre'], keepSubs: [], preferredAudio: null, preferredSub: null })
      expect(res.queued).toBe(1); expect(res.warnings.join(' ')).toMatch(/original main audio \(Japanese\)/)
      const id = t.queue.list()[0]!.id
      await waitFor(() => ['done', 'failed'].includes(t.get(id).status), 'job')
      const info = await probeFile(ffprobe, t.get(id).outputPath)
      expect(info.audio.map((a) => a.language)).toEqual(['jpn']); expect(info.subtitles).toHaveLength(0)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('skips a file that needs no change, and refuses the original folder', async () => {
    const t = setup()
    try {
      const skipped = await enqueueTracks(t.queue, ffprobe, { outputDir: t.out, inputs: [t.src], keepAudio: ['jpn', 'eng'], keepSubs: ['eng', 'spa'], preferredAudio: null, preferredSub: null })
      expect(skipped.queued).toBe(0); expect(skipped.warnings[0]).toMatch(/Skipped/)
      const same = await enqueueTracks(t.queue, ffprobe, { outputDir: t.dir, inputs: [t.src], keepAudio: ['eng'], keepSubs: [], preferredAudio: null, preferredSub: null })
      expect(same.queued).toBe(0); expect(same.errors[0]).toMatch(/same as the original/)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })
})
