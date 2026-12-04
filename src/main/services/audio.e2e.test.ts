// End to end with real ffmpeg: pulls the sound out of generated videos and checks the results by decoding them completely.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AUDIO_TARGET_IDS, AUDIO_TARGETS, type AudioTargetId } from '@shared/formats'
import type { AudioRequest, Job } from '@shared/types'
import { enqueueAudio } from './audioJobs'
import { probeFile } from './ffprobe'
import { JobQueue } from './queue'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor(cond: () => boolean, what: string, ms = 60_000): Promise<void> {
  const start = Date.now()
  while (!cond()) { if (Date.now() - start > ms) throw new Error(`Timed out waiting for: ${what}`); await sleep(50) }
}
const run = (args: string[]) => execFileSync(ffmpeg, ['-y', '-v', 'error', ...args], { stdio: 'ignore' })

/** Decodes the whole file; any complaint at all (the -v error level prints only real problems) fails the test. */
function decodeFully(file: string): string {
  return execFileSync(ffmpeg, ['-v', 'error', '-xerror', '-i', file, '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}
interface Raw { streams: { codec_type: string; codec_name: string; channels?: number; tags?: Record<string, string> }[]; chapters: unknown[]; format: { format_name: string; duration: string; tags?: Record<string, string> } }
const raw = (file: string): Raw => JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', file], { encoding: 'utf8' })) as Raw
const tag = (tags: Record<string, string> | undefined, key: string) => Object.entries(tags ?? {}).find(([k]) => k.toLowerCase() === key)?.[1]
/** md5 of the first audio stream's packets, exactly as stored (so equal hashes mean "copied, not re-encoded"). */
const audioHash = (f: string, audioIndex = 0) => execFileSync(ffmpeg, ['-v', 'error', '-i', f, '-map', `0:a:${audioIndex}`, '-c', 'copy', '-f', 'md5', '-'], { encoding: 'utf8' }).trim()

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('extract audio e2e', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind audio '))
    // Two audio tracks, told apart by their channel count: Japanese mono (the default one) and English stereo.
    const two = join(dir, 'Show S01E01.mkv')
    writeFileSync(join(dir, 'meta.txt'), ';FFMETADATA1\ntitle=Test Song\nartist=Test Artist\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1500\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1500\nEND=3000\ntitle=Two\n')
    run(['-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x180:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=3',
      '-i', join(dir, 'meta.txt'), '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map_metadata', '3', '-map_chapters', '3',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac:a:0', '1', '-ac:a:1', '2',
      '-metadata:s:a:0', 'language=jpn', '-metadata:s:a:1', 'language=eng', '-disposition:a:0', 'default', '-disposition:a:1', '0', two])
    const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {} })
    const get = (id: string): Job => queue.list().find((j) => j.id === id)!
    /** Adds the request's jobs and waits until every one of them has ended. */
    const go = async (req: Partial<AudioRequest> & { inputs: string[] }) => {
      const before = queue.list().length
      const res = await enqueueAudio(queue, ffprobe, { outputDir: join(dir, 'out'), target: 'mp3', kbps: null, track: null, reencode: false, ...req })
      const ids = queue.list().slice(before).map((j) => j.id)
      await waitFor(() => ids.every((id) => ['done', 'failed', 'cancelled'].includes(get(id).status)), 'jobs')
      return { res, jobs: ids.map(get) }
    }
    return { dir, two, queue, go, out: join(dir, 'out'), cleanup: () => rmSync(dir, { recursive: true, force: true }) }
  }

  it.each(AUDIO_TARGET_IDS.map((id) => [id]))('extracts %s from a file with two audio tracks and decodes completely', async (id) => {
    const t = setup()
    try {
      const target = id as AudioTargetId
      const { res, jobs } = await t.go({ inputs: [t.two], target, track: 'eng' })
      expect(res.errors).toEqual([]); expect(res.queued).toBe(1)
      const job = jobs[0]!
      expect(job.status).toBe('done'); expect(job.title).toBe('Extract audio: Show S01E01.mkv'); expect(job.showSavings).toBe(false)
      expect(job.outputPath.endsWith(`Show S01E01_audio${AUDIO_TARGETS[target].extension}`)).toBe(true)
      expect(job.outputSize).toBeGreaterThan(0)
      expect(decodeFully(job.outputPath)).toBe('')
      const p = raw(job.outputPath)
      expect(p.streams.map((s) => s.codec_type)).toEqual(['audio']) // no picture, no subtitles, no data
      expect(p.streams[0]!.codec_name).toBe(AUDIO_TARGETS[target].codec)
      expect(p.streams[0]!.channels).toBe(2) // the English (stereo) track, not the default mono one
      expect(Math.abs(Number(p.format.duration) - 3)).toBeLessThan(0.4)
      expect(p.chapters).toHaveLength(0)
      // Title and artist survive. Ogg files (Opus) report them on the stream, the others on the file.
      expect(tag(p.format.tags, 'title') ?? tag(p.streams[0]!.tags, 'title')).toBe('Test Song')
      expect(tag(p.format.tags, 'artist') ?? tag(p.streams[0]!.tags, 'artist')).toBe('Test Artist')
      expect(p.format.format_name).toBe({ mp3: 'mp3', aac: 'mov,mp4,m4a,3gp,3g2,mj2', flac: 'flac', opus: 'ogg' }[target])
      expect(existsSync(t.two)).toBe(true)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('without a language choice it uses the default track', async () => {
    const t = setup()
    try {
      const { jobs } = await t.go({ inputs: [t.two], target: 'flac' })
      expect(jobs[0]!.status).toBe('done')
      expect(raw(jobs[0]!.outputPath).streams[0]!.channels).toBe(1) // the Japanese mono track is flagged default
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('a language the file does not have falls back to the default track with a warning', async () => {
    const t = setup()
    try {
      const { res, jobs } = await t.go({ inputs: [t.two], target: 'mp3', track: 'fre' })
      expect(res.queued).toBe(1)
      expect(res.warnings).toEqual(['Show S01E01.mkv: There is no French audio in this file, so its default track (Japanese) was used.'])
      expect(raw(jobs[0]!.outputPath).streams[0]!.channels).toBe(1)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('copies AAC into .m4a without re-encoding, and "re-encode anyway" really converts', async () => {
    const t = setup()
    try {
      const copy = await t.go({ inputs: [t.two], target: 'aac', track: 'eng' })
      const c = copy.jobs[0]!
      expect(c.status).toBe('done'); expect(c.outputPath.endsWith('.m4a')).toBe(true)
      expect(audioHash(c.outputPath)).toBe(audioHash(t.two, 1)) // identical packets: copied
      expect(decodeFully(c.outputPath)).toBe('')
      const again = await t.go({ inputs: [t.two], target: 'aac', track: 'eng', reencode: true, kbps: 96 })
      const r = again.jobs[0]!
      expect(r.status).toBe('done'); expect(r.outputPath).not.toBe(c.outputPath) // the first name is taken, so this one got a number
      expect(audioHash(r.outputPath)).not.toBe(audioHash(t.two, 1))
      expect(decodeFully(r.outputPath)).toBe('')
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it.each([['mp3', '.mp3'], ['flac', '.flac'], ['opus', '.opus']])('copies a %s track into its own file without re-encoding', async (codec, ext) => {
    const t = setup()
    try {
      const enc = { mp3: 'libmp3lame', flac: 'flac', opus: 'libopus' }[codec as 'mp3']
      const src = join(t.dir, `has ${codec}.mkv`)
      run(['-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', enc, src])
      const { res, jobs } = await t.go({ inputs: [src], target: codec as AudioTargetId })
      expect(res.errors).toEqual([]); expect(jobs[0]!.status).toBe('done'); expect(jobs[0]!.outputPath.endsWith(ext)).toBe(true)
      expect(audioHash(jobs[0]!.outputPath)).toBe(audioHash(src))
      expect(decodeFully(jobs[0]!.outputPath)).toBe('')
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  describe('5.1 sources', () => {
    const surround = (t: ReturnType<typeof setup>, codec: string) => {
      const src = join(t.dir, `surround ${codec}.mkv`)
      run(['-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', codec, '-ac', '6', src])
      return src
    }
    it('MP3 mixes a 5.1 source down to stereo and warns', async () => {
      const t = setup()
      try {
        const src = surround(t, 'ac3')
        expect((await probeFile(ffprobe, src)).audio[0]!.channels).toBe(6)
        const { res, jobs } = await t.go({ inputs: [src], target: 'mp3' })
        expect(jobs[0]!.status).toBe('done')
        expect(raw(jobs[0]!.outputPath).streams[0]!.channels).toBe(2)
        expect(res.warnings).toEqual(['surround ac3.mkv: The audio has 6 channels, but MP3 holds at most stereo, so it was mixed down to stereo.'])
        expect(decodeFully(jobs[0]!.outputPath)).toBe('')
      } finally { await t.queue.shutdown(); t.cleanup() }
    })
    it.each([['opus'], ['aac'], ['flac']])('%s keeps all 6 channels from an AC-3 5.1(side) source, without a warning', async (id) => {
      const t = setup()
      try {
        const { res, jobs } = await t.go({ inputs: [surround(t, 'ac3')], target: id as AudioTargetId })
        expect(res.warnings).toEqual([]); expect(jobs[0]!.status).toBe('done')
        expect(raw(jobs[0]!.outputPath).streams[0]!.channels).toBe(6)
        expect(decodeFully(jobs[0]!.outputPath)).toBe('')
      } finally { await t.queue.shutdown(); t.cleanup() }
    })
  })

  it('a file with no audio is skipped, and the others in the batch still run', async () => {
    const t = setup()
    try {
      const silent = join(t.dir, 'Silent.mp4')
      run(['-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x90:rate=10', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', silent])
      const { res, jobs } = await t.go({ inputs: [silent, t.two], target: 'mp3' })
      expect(res.queued).toBe(1); expect(res.errors).toEqual([])
      expect(res.warnings).toEqual(['Silent.mp4: No audio in this file. Skipped.'])
      expect(jobs).toHaveLength(1); expect(basename(jobs[0]!.inputPaths[0]!)).toBe('Show S01E01.mkv')
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('refuses the originals\' own folder, and names several files without clashes', async () => {
    const t = setup()
    try {
      const same = await t.go({ inputs: [t.two], outputDir: t.dir })
      expect(same.res.queued).toBe(0); expect(same.res.errors[0]).toMatch(/same as the original/)
      const sub = join(t.dir, 'more'); const copy = join(sub, 'Show S01E01.mkv')
      run(['-i', t.two, '-map', '0', '-c', 'copy', join(t.dir, 'tmp.mkv')])
      await import('node:fs').then((fs) => { fs.mkdirSync(sub); fs.renameSync(join(t.dir, 'tmp.mkv'), copy) })
      const both = await t.go({ inputs: [t.two, copy], target: 'opus' })
      expect(both.res.queued).toBe(2)
      expect(new Set(both.jobs.map((j) => j.outputPath)).size).toBe(2)
      expect(both.jobs.map((j) => basename(j.outputPath)).sort()).toEqual(['Show S01E01_audio (2).opus', 'Show S01E01_audio.opus'])
      expect(both.jobs.every((j) => j.status === 'done')).toBe(true)
    } finally { await t.queue.shutdown(); t.cleanup() }
  })

  it('a damaged file is reported by name and does not stop the batch', async () => {
    const t = setup()
    try {
      const bad = join(t.dir, 'broken.mp4'); writeFileSync(bad, 'this is not a video')
      const { res, jobs } = await t.go({ inputs: [bad, t.two], target: 'mp3' })
      expect(res.queued).toBe(1); expect(res.errors).toHaveLength(1); expect(res.errors[0]).toMatch(/^broken\.mp4: /)
      expect(res.errors[0]).not.toMatch(/ffmpeg|ffprobe/i)
      expect(jobs[0]!.status).toBe('done')
    } finally { await t.queue.shutdown(); t.cleanup() }
  })
})
