// End to end with real ffmpeg: the batch savings estimate. The sample goes through the preview service (no queue, no pictures) and the
// prediction is compared with what really converting every file produces. Skipped automatically if the binaries are not available.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { estimateBatch, pickRepresentative, sampleRatio } from '@shared/batchEstimate'
import { convertRows } from '@shared/convertView'
import type { ConvertOptions, MediaInfo } from '@shared/types'
import { buildConvertArgs } from '../builders/convert'
import { buildFullArgs } from './command'
import { probeFile } from './ffprobe'
import { createPreviewService } from './preview'
import { runFfmpeg } from './runner'
import { tempRoot } from './tempFiles'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const opts = (o: Partial<ConvertOptions> = {}): ConvertOptions => ({ preset: 'smaller', container: 'mkv', rateMode: 'crf', crf: 30, videoKbps: 300, targetMB: 2, audioKbps: 96, speed: 'ultrafast', audio: 'auto', keepSubs: true, maxHeight: null, ...o })
const left = (root: string) => (existsSync(root) ? readdirSync(root) : [])

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('batch savings estimate e2e', () => {
  const setup = async (seconds: number[] = [40, 60, 90]) => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind estimate '))
    const root = tempRoot(dir)
    const infos: Record<string, MediaInfo> = {}
    for (const [i, sec] of seconds.entries()) {
      const src = join(dir, `Episode 0${i + 1}.mkv`)
      execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', `testsrc2=duration=${sec}:size=320x180:rate=24`, '-f', 'lavfi', '-i', `sine=duration=${sec}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src], { stdio: 'ignore' })
      infos[src] = await probeFile(ffprobe, src)
    }
    const events: { id: string }[] = []
    const svc = createPreviewService({ ffmpegPath: () => ffmpeg, ffprobePath: () => ffprobe, onProgress: (p) => events.push(p), tempRoot: root })
    const rowsFor = (o: ConvertOptions, edits: Record<string, boolean> = {}) =>
      convertRows(Object.keys(infos), infos, edits, { preset: o.preset, format: o.container, audio: o.audio, keepSubs: o.keepSubs, maxHeight: o.maxHeight, rateMode: o.rateMode, targetMB: o.targetMB, audioKbps: o.audioKbps })
    /** What converting every file for real produces, in bytes. */
    const convertAll = async (o: ConvertOptions) => {
      let total = 0
      for (const [src, info] of Object.entries(infos)) {
        const out = join(dir, `out ${Math.random().toString(36).slice(2)}.mkv`)
        const { args } = buildConvertArgs(src, info, out, o)
        const r = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(args), durationSec: info.durationSec, onProgress: () => {} }).promise
        expect(r.exitCode).toBe(0)
        total += statSync(out).size
      }
      return total
    }
    return { dir, root, infos, svc, events, rowsFor, convertAll, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
  }

  it('Quality mode: one 15 s sample (no pictures) predicts the size of converting every file', async () => {
    const t = await setup()
    try {
      const o = opts()
      const rows = t.rowsFor(o)
      const rep = pickRepresentative(rows)
      expect(rep).not.toBeNull()
      const sample = await t.svc.start('est1', rep!.path, o, { frames: false })
      expect(sample.ok).toBe(true)
      if (!sample.ok) return
      expect(sample.originalFrame).toBeNull(); expect(sample.compressedFrame).toBeNull()
      expect(left(t.root)).toEqual([]) // the sample file is gone
      const ratio = sampleRatio(sample.stats)
      expect(ratio).not.toBeNull()
      const e = estimateBatch({ rows, ratio, mode: 'crf', basedOn: rep!.path })!
      expect(e).toMatchObject({ filesCovered: 3, filesCopied: 0, filesSkipped: 0, rough: false })
      expect(e.beforeBytes).toBe(Object.values(t.infos).reduce((n, i) => n + (i.sizeBytes ?? 0), 0))
      const actual = await t.convertAll(o)
      expect(e.afterBytes).toBeGreaterThan(actual * 0.7); expect(e.afterBytes).toBeLessThan(actual * 1.3) // extrapolated from one file: a rough guide, not exact
      expect(e.savedBytes).toBe(e.beforeBytes - e.afterBytes)
    } finally { t.cleanup() }
  })

  it('Quality mode: files that are skipped stay at their size in the estimate', async () => {
    const t = await setup([40, 50])
    try {
      const o = opts()
      const [first] = Object.keys(t.infos)
      const rows = t.rowsFor(o, { [first!]: true })
      const rep = pickRepresentative(rows)
      expect(rep?.path).not.toBe(first)
      const sample = await t.svc.start('est2', rep!.path, o, { frames: false })
      if (!sample.ok) throw new Error(sample.message)
      const e = estimateBatch({ rows, ratio: sampleRatio(sample.stats), mode: 'crf', basedOn: rep!.path })!
      expect(e).toMatchObject({ filesCovered: 1, filesSkipped: 1 })
      expect(e.afterBytes).toBeLessThan(e.beforeBytes)
      expect(e.afterBytes).toBeGreaterThan(t.infos[first!]!.sizeBytes!) // the skipped file is still in there in full
    } finally { t.cleanup() }
  })

  it('Target file size mode: instant, no sample, and close to what the jobs really produce', async () => {
    const t = await setup([40, 60])
    try {
      const o = opts({ rateMode: 'size', targetMB: 2 })
      const rows = t.rowsFor(o)
      const e = estimateBatch({ rows, ratio: null, mode: 'size' })! // no preview run at all
      expect(t.events).toHaveLength(0); expect(left(t.root)).toEqual([])
      expect(e.filesCovered).toBe(2); expect(e.basedOn).toBeNull()
      const actual = await t.convertAll(o)
      expect(e.afterBytes).toBeGreaterThan(actual * 0.7); expect(e.afterBytes).toBeLessThan(actual * 1.3)
    } finally { t.cleanup() }
  })

  it('Bitrate mode: instant, no sample, and in the neighbourhood of the real result', async () => {
    const t = await setup([40, 60])
    try {
      const o = opts({ rateMode: 'bitrate', videoKbps: 300, audioKbps: 96 })
      const e = estimateBatch({ rows: t.rowsFor(o), ratio: null, mode: 'bitrate', videoKbps: 300, audioKbps: 96 })!
      expect(t.events).toHaveLength(0)
      const actual = await t.convertAll(o)
      expect(e.afterBytes).toBeGreaterThan(actual * 0.6); expect(e.afterBytes).toBeLessThan(actual * 1.6) // one-pass bitrate: the encoder only follows it on average
    } finally { t.cleanup() }
  })

  it('the estimate and a per-file preview cannot run at the same time: the second is refused and nothing is left behind', async () => {
    const t = await setup([40])
    try {
      const [src] = Object.keys(t.infos)
      const o = opts({ speed: 'slow', crf: 18 })
      const first = t.svc.start('pv', src!, o)
      const refused = await t.svc.start('est3', src!, o, { frames: false })
      expect(refused).toMatchObject({ ok: false, cancelled: false }); expect(!refused.ok && refused.message).toMatch(/already running/)
      t.svc.cancel('pv')
      expect(await first).toMatchObject({ ok: false, cancelled: true })
      expect(left(t.root)).toEqual([])
    } finally { t.cleanup() }
  })

  it('Cancel on an estimate sample stops it and removes its temp file', async () => {
    const t = await setup([40])
    try {
      const [src] = Object.keys(t.infos)
      const done = t.svc.start('est4', src!, opts({ speed: 'slow', crf: 18 }), { frames: false })
      const begin = Date.now()
      while (t.events.length === 0 && Date.now() - begin < 30_000) await new Promise((r) => setTimeout(r, 20))
      t.svc.cancel('est4')
      expect(await done).toMatchObject({ ok: false, cancelled: true })
      expect(left(t.root)).toEqual([]); expect(t.svc.hasActive()).toBe(false)
    } finally { t.cleanup() }
  })
})
