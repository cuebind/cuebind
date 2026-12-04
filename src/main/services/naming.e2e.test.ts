// The real job services with a real ffprobe: default output names must be exactly what Cuebind produced before templates,
// and templates must apply to both. Uses a stub queue, so nothing is encoded.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_TEMPLATES } from '@shared/nameTemplate'
import type { ConvertPlan, JobSpec, MergePlan } from '@shared/types'
import { enqueueConvert } from './convertJobs'
import { enqueueMerge } from './subtitleJobs'
import type { JobQueue } from './queue'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const SRT = '1\n00:00:00,000 --> 00:00:01,000\nHi\n'
const stub = () => { const specs: JobSpec[] = []; return { specs, queue: { add: (s: JobSpec) => { specs.push(s); return {} } } as unknown as JobQueue } }

const convertPlan = (dir: string, input: string, o: Partial<ConvertPlan>): ConvertPlan => ({
  outputDir: dir, inputs: [input], preset: 'smaller', container: 'mkv', rateMode: 'crf', crf: 24, videoKbps: 2500, targetMB: 25, audioKbps: 192, speed: 'fast', audio: 'auto', keepSubs: true, maxHeight: null, ...o
})

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('output names through the job services', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind naming '))
    const video = join(dir, 'Show S01E02.mkv')
    execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x180:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { stdio: 'ignore' })
    const sub = join(dir, 'Show S01E02.en.srt'); writeFileSync(sub, SRT)
    return { dir, video, sub, out: join(dir, 'out') }
  }

  it('defaults reproduce the old names for soft, burned and every convert preset', async () => {
    const t = setup()
    try {
      const names: string[] = []
      for (const mode of ['soft', 'burn'] as const) {
        const { specs, queue } = stub()
        const plan: MergePlan = { mode, format: 'mkv', outputDir: t.out, items: [{ video: t.video, subs: [{ path: t.sub, language: 'eng', isDefault: true }] }] }
        await enqueueMerge(queue, ffprobe, plan) // no templates argument = defaults
        names.push(basename(specs[0]!.outputPath))
      }
      for (const [preset, container] of [['smaller', 'mkv'], ['same', 'mp4']] as const) {
        const { specs, queue } = stub()
        await enqueueConvert(queue, ffprobe, convertPlan(t.out, t.video, { preset, container }))
        names.push(basename(specs[0]!.outputPath))
      }
      expect(names).toEqual(['Show S01E02_subbed.mkv', 'Show S01E02_burned.mkv', 'Show S01E02_h265.mkv', 'Show S01E02_converted.mp4'])
    } finally { rmSync(t.dir, { recursive: true, force: true }) }
  })

  it('Same quality uses the Change format pattern only when the file type changes', async () => {
    const t = setup()
    try {
      const templates = { ...DEFAULT_TEMPLATES, convert: '{name} CONVERT', convertFormat: '{name} CHANGED to {format}' }
      const run = async (container: ConvertPlan['container'], preset: ConvertPlan['preset'] = 'same') => {
        const { specs, queue } = stub()
        await enqueueConvert(queue, ffprobe, convertPlan(t.out, t.video, { preset, container }), templates)
        return specs.map((s) => basename(s.outputPath))
      }
      expect(await run('avi')).toEqual(['Show S01E02 CHANGED to avi.avi'])  // mkv -> avi
      expect(await run('mpeg')).toEqual(['Show S01E02 CHANGED to mpeg.mpg']) // {format} is the id, the extension is .mpg
      // Same container: not a format change, so the Convert pattern applies (the page itself skips such files unless overridden).
      expect(await run('mkv')).toEqual(['Show S01E02 CONVERT.mkv'])
    } finally { rmSync(t.dir, { recursive: true, force: true }) }
  })

  it('other goals keep the Convert pattern even when the file type changes', async () => {
    const t = setup()
    try {
      const templates = { ...DEFAULT_TEMPLATES, convert: '{name} CONVERT {format}', convertFormat: '{name} CHANGED' }
      const { specs, queue } = stub()
      await enqueueConvert(queue, ffprobe, convertPlan(t.out, t.video, { preset: 'smaller', container: 'mp4' }), templates)
      expect(specs.map((s) => basename(s.outputPath))).toEqual(['Show S01E02 CONVERT mp4.mp4'])
    } finally { rmSync(t.dir, { recursive: true, force: true }) }
  })

  it('applies custom templates with resolution, codec, language and CRF', async () => {
    const t = setup()
    try {
      const templates = { ...DEFAULT_TEMPLATES, subtitlesSoft: '{name} [{lang}] [{mode}]', convert: '{name} {resolution} {vcodec} crf{crf} {bitrate}' }
      const a = stub()
      await enqueueMerge(a.queue, ffprobe, { mode: 'soft', format: 'mkv', outputDir: t.out, items: [{ video: t.video, subs: [{ path: t.sub, language: 'eng', isDefault: true }] }] }, templates)
      expect(basename(a.specs[0]!.outputPath)).toBe('Show S01E02 [eng] [soft].mkv')
      const b = stub()
      await enqueueConvert(b.queue, ffprobe, convertPlan(t.out, t.video, {}), templates)
      expect(basename(b.specs[0]!.outputPath)).toBe('Show S01E02 180p hevc crf24.mkv') // empty {bitrate} leaves no trailing space
    } finally { rmSync(t.dir, { recursive: true, force: true }) }
  })

  it('keeps names unique inside one batch', async () => {
    const t = setup()
    try {
      const { specs, queue } = stub()
      await enqueueConvert(queue, ffprobe, convertPlan(t.out, t.video, { inputs: [t.video, t.video, t.video] }))
      expect(specs.map((s) => basename(s.outputPath))).toEqual(['Show S01E02_h265.mkv', 'Show S01E02_h265 (2).mkv', 'Show S01E02_h265 (3).mkv'])
    } finally { rmSync(t.dir, { recursive: true, force: true }) }
  })
})
