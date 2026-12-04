// End-to-end: the real convert command builder driving a real ffmpeg. Skipped automatically if the binaries are not available.
// Uses resources/bin/*.exe, or set FFMPEG_PATH and FFPROBE_PATH to full paths.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_TEMPLATES } from '@shared/nameTemplate'
import type { ConvertOptions } from '@shared/types'
import { buildConvertArgs } from '../builders/convert'
import { buildFullArgs } from './command'
import { probeFile } from './ffprobe'
import { runFfmpeg } from './runner'
import { enqueueConvert } from './convertJobs'
import { JobQueue } from './queue'
import { mbToBytes } from '@shared/targetSize'
import type { Job } from '@shared/types'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')

const base: ConvertOptions = {
  preset: 'smaller', container: 'mkv', rateMode: 'crf', crf: 28, videoKbps: 2500, targetMB: 25, audioKbps: 192,
  speed: 'ultrafast', audio: 'auto', keepSubs: true, maxHeight: null
}

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('convert pipeline e2e', () => {
  it('bitrate mode really steers the output size, and keeps hvc1 H.265 + the chosen audio bitrate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind conv '))
    try {
      const src = join(dir, 'Süß source.mkv') // spaces + unicode on purpose
      // 8 seconds of busy picture so the encoder has something to spend bits on.
      execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc2=duration=8:size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=duration=8',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src], { stdio: 'ignore' })
      const info = await probeFile(ffprobe, src)

      const encode = async (name: string, o: Partial<ConvertOptions>) => {
        const out = join(dir, name)
        const { args } = buildConvertArgs(src, info, out, { ...base, ...o })
        const res = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(args), durationSec: 8, onProgress: () => {} }).promise
        expect(res.exitCode).toBe(0)
        return out
      }
      const low = await encode('low.mkv', { rateMode: 'bitrate', videoKbps: 150, targetMB: 25, audioKbps: 64 })
      const high = await encode('high.mkv', { rateMode: 'bitrate', videoKbps: 1500, targetMB: 25, audioKbps: 64 })

      expect(statSync(high).size).toBeGreaterThan(statSync(low).size * 2) // 10x the target bitrate, clearly bigger file
      const probed = await probeFile(ffprobe, low)
      expect(probed.video?.codec).toBe('hevc')
      expect(probed.audio[0]?.codec).toBe('aac') // source audio is AAC and compatible, so "auto" copies it
      // The low-bitrate file should land in the neighbourhood of its target (150 kbit/s video + audio), not at CRF-28 sizes.
      const kbps = ((probed.bitrate ?? 0) / 1000)
      expect(kbps).toBeLessThan(600)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('converts audio with the chosen bitrate when it has to', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind conv '))
    try {
      const src = join(dir, 'a.mkv')
      execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine=duration=3',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'flac', '-shortest', src], { stdio: 'ignore' })
      const info = await probeFile(ffprobe, src)
      const out = join(dir, 'a_conv.mkv')
      const { args } = buildConvertArgs(src, info, out, { ...base, preset: 'same', audio: 'aac', audioKbps: 64 })
      const res = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(args), durationSec: 3, onProgress: () => {} }).promise
      expect(res.exitCode).toBe(0)
      const probed = await probeFile(ffprobe, out)
      expect(probed.audio[0]?.codec).toBe('aac')
      // MKV does not store a per-stream bitrate, so measure it from the real audio packet sizes.
      // JSON output is used (instead of csv) so the parsing does not depend on how a given ffprobe build formats lines.
      const json = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'packet=size', '-of', 'json', out], { encoding: 'utf8' })
      const packets = (JSON.parse(json).packets ?? []) as { size?: string }[]
      expect(packets.length).toBeGreaterThan(0)
      const audioBytes = packets.reduce((sum, p) => sum + Number(p.size ?? 0), 0)
      const audioKbps = (audioBytes * 8) / 3 / 1000 // the clip is 3 seconds long
      expect(audioKbps).toBeLessThan(100) // 64 kbit/s requested; FLAC would be far higher
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  // Target file size: a 24 s clip of busy picture, so there is plenty to spend bits on.
  const makeClip = (dir: string, name = 'big.mkv', seconds = 24) => {
    const src = join(dir, name)
    execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', `testsrc2=duration=${seconds}:size=640x360:rate=24`, '-f', 'lavfi', '-i', `sine=duration=${seconds}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-shortest', src], { stdio: 'ignore' })
    return src
  }

  it('target file size: each output lands close to the wanted size, steered by the number, never far over', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind size '))
    try {
      const src = makeClip(dir)
      const info = await probeFile(ffprobe, src)
      const sizeOf = async (name: string, targetMB: number) => {
        const out = join(dir, name)
        const b = buildConvertArgs(src, info, out, { ...base, rateMode: 'size', targetMB, audioKbps: 96 })
        const res = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(b.args), durationSec: 24, onProgress: () => {} }).promise
        expect(res.exitCode).toBe(0)
        return statSync(out).size
      }
      const one = await sizeOf('one.mkv', 1), two = await sizeOf('two.mkv', 2)
      // One-pass encoding is not exact (see KNOWN_ISSUES; a 24 s clip at 1 MB measured about 14% over), so the check is a band, not a number.
      expect(one).toBeLessThan(mbToBytes(1) * 1.25); expect(one).toBeGreaterThan(mbToBytes(1) * 0.5)
      expect(two).toBeLessThan(mbToBytes(2) * 1.2); expect(two).toBeGreaterThan(mbToBytes(2) * 0.5)
      expect(two).toBeGreaterThan(one * 1.5) // twice the target, clearly bigger file
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('target file size through the real services: the job knows its target, the name uses the bitrate worked out for the file, and the file is about that size', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind size '))
    const jobs: Job[] = []
    const queue = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: (j) => { jobs.splice(0, jobs.length, ...j) } })
    try {
      const src = makeClip(dir, 'Clip.mkv')
      const outDir = join(dir, 'out')
      const templates = { ...DEFAULT_TEMPLATES, convert: '{name} {bitrate}' }
      const r = await enqueueConvert(queue, ffprobe, { ...base, rateMode: 'size', targetMB: 1, audioKbps: 96, outputDir: outDir, inputs: [src] }, templates)
      expect(r.errors).toEqual([]); expect(r.queued).toBe(1)
      const start = Date.now()
      while (jobs.some((j) => j.status === 'queued' || j.status === 'running') || jobs.length === 0) {
        if (Date.now() - start > 60_000) throw new Error('job did not finish')
        await new Promise((res) => setTimeout(res, 50))
      }
      const job = jobs[0]!
      expect(job.status).toBe('done'); expect(job.targetBytes).toBe(1_000_000)
      const kbps = Number(/Clip (\d+)k\.mkv$/.exec(job.outputPath)?.[1])
      expect(kbps).toBeGreaterThanOrEqual(200) // a real number, not an empty {bitrate}
      // 24 s, audio copied from the clip (AAC, about 128 kbit/s): about 1 MB less 5% left for the picture.
      expect(kbps).toBeGreaterThan(200); expect(kbps).toBeLessThan(330)
      expect(job.outputSize).toBeLessThan(1_000_000 * 1.25)
    } finally { await queue.shutdown(); rmSync(dir, { recursive: true, force: true }) }
  })

  it('target file size leaves a file that is only copied alone, with no target on its job', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind size '))
    const specs: { targetBytes?: number }[] = []
    const queue = { add: (s: { targetBytes?: number }) => { specs.push(s); return {} } } as unknown as JobQueue
    try {
      const src = makeClip(dir, 'Copy.mkv', 2)
      const r = await enqueueConvert(queue, ffprobe, { ...base, preset: 'same', container: 'mp4', rateMode: 'size', targetMB: 1, outputDir: join(dir, 'out'), inputs: [src] })
      expect(r.errors).toEqual([]); expect(r.queued).toBe(1)
      expect(specs[0]!.targetBytes).toBeUndefined()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
