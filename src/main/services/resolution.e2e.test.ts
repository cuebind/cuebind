// End-to-end: the Resolution option through the real command builder and a real ffmpeg. Outputs are decoded completely and their
// size is measured. Skipped automatically if the binaries are not available.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ConvertOptions, ConvertPlan, JobSpec } from '@shared/types'
import { buildConvertArgs } from '../builders/convert'
import { buildFullArgs } from './command'
import { enqueueConvert } from './convertJobs'
import { probeFile } from './ffprobe'
import type { JobQueue } from './queue'
import { runFfmpeg } from './runner'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const base: ConvertOptions = { preset: 'same', container: 'mp4', rateMode: 'crf', crf: 28, videoKbps: 2500, targetMB: 25, audioKbps: 128, speed: 'ultrafast', audio: 'auto', keepSubs: true, maxHeight: null }

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('resolution e2e', () => {
  const make = (dir: string, name: string, size: string) => {
    const src = join(dir, name)
    execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', `testsrc2=duration=1:size=${size}:rate=10`, '-f', 'lavfi', '-i', 'sine=duration=1',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src], { stdio: 'ignore' })
    return src
  }
  /** Converts, decodes the whole output (-f null must succeed) and returns its size. */
  const convert = async (src: string, out: string, o: Partial<ConvertOptions>) => {
    const info = await probeFile(ffprobe, src)
    const b = buildConvertArgs(src, info, out, { ...base, ...o })
    const res = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(b.args), durationSec: 1, onProgress: () => {} }).promise
    expect(res.exitCode).toBe(0)
    execFileSync(ffmpeg, ['-v', 'error', '-i', out, '-f', 'null', '-'], { stdio: 'pipe' }) // throws when decoding fails
    const v = (await probeFile(ffprobe, out)).video!
    return { width: v.width, height: v.height, mode: b.mode }
  }

  it('landscape: the height becomes the cap and the width follows (even)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind res '))
    try {
      const src = make(dir, 'wide.mkv', '1280x720')
      expect(await convert(src, join(dir, 'a.mp4'), { maxHeight: 480 })).toEqual({ width: 854, height: 480, mode: 'encode' })
      const odd = make(dir, 'odd.mkv', '1000x562')
      const r = await convert(odd, join(dir, 'b.mp4'), { maxHeight: 480 })
      expect(r.height).toBe(480); expect(r.width! % 2).toBe(0); expect(Math.abs(r.width! - 1000 * 480 / 562)).toBeLessThanOrEqual(1)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('portrait: the SHORTER side is limited, so 1080x1920 at 720 becomes 720x1280, and at 1080 is not touched', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind res '))
    try {
      const src = make(dir, 'tall.mkv', '1080x1920')
      expect(await convert(src, join(dir, 'a.mp4'), { maxHeight: 720 })).toEqual({ width: 720, height: 1280, mode: 'encode' })
      expect(await convert(src, join(dir, 'b.mp4'), { maxHeight: 1080 })).toEqual({ width: 1080, height: 1920, mode: 'copy' }) // not shrunk, not even re-encoded
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('a source already smaller than the cap comes out unchanged in size', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind res '))
    try {
      const src = make(dir, 'small.mkv', '640x360')
      expect(await convert(src, join(dir, 'a.mp4'), { maxHeight: 720 })).toEqual({ width: 640, height: 360, mode: 'copy' })
      expect(await convert(src, join(dir, 'b.mp4'), { preset: 'smaller', maxHeight: 720 })).toMatchObject({ width: 640, height: 360, mode: 'encode' }) // re-encoded for H.265, same size
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('Smaller file (H.265) resizes too, and the whole file decodes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind res '))
    try {
      const src = make(dir, 'wide.mkv', '1280x720')
      expect(await convert(src, join(dir, 'a.mkv'), { preset: 'smaller', container: 'mkv', maxHeight: 480 })).toMatchObject({ height: 480, mode: 'encode' })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('{resolution} in a file name is the OUTPUT height', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind res '))
    try {
      const wide = make(dir, 'wide.mkv', '1280x720'), tall = make(dir, 'tall.mkv', '1080x1920')
      const specs: JobSpec[] = []
      const queue = { add: (s: JobSpec) => { specs.push(s); return {} } } as unknown as JobQueue
      const plan = (input: string, maxHeight: ConvertPlan['maxHeight']): ConvertPlan => ({ ...base, outputDir: join(dir, 'out'), inputs: [input], maxHeight })
      const templates = { ...(await import('@shared/nameTemplate')).DEFAULT_TEMPLATES, convertFormat: '{name} [{resolution}]', convert: '{name} [{resolution}]' }
      await enqueueConvert(queue, ffprobe, plan(wide, 480), templates)
      await enqueueConvert(queue, ffprobe, plan(tall, 720), templates)
      await enqueueConvert(queue, ffprobe, plan(wide, null), templates)
      expect(specs.map((s) => basename(s.outputPath))).toEqual(['wide [480p].mp4', 'tall [1280p].mp4', 'wide [720p].mp4'])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
