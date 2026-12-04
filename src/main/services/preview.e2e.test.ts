// End to end with real ffmpeg: the test-encode preview in CRF and bitrate mode, and cancelling it.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ConvertOptions, PreviewProgress } from '@shared/types'
import { createPreviewService } from './preview'
import { tempRoot } from './tempFiles'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const opts = (o: Partial<ConvertOptions> = {}): ConvertOptions => ({ preset: 'smaller', container: 'mkv', rateMode: 'crf', crf: 28, videoKbps: 800, targetMB: 25, audioKbps: 128, speed: 'ultrafast', audio: 'auto', keepSubs: true, maxHeight: null, ...o })
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const pngBytes = (url: string) => Buffer.from(url.replace('data:image/png;base64,', ''), 'base64')
const left = (root: string) => (existsSync(root) ? readdirSync(root) : [])

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('test-encode preview e2e', () => {
  const setup = (size = '320x180', seconds = 40) => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind preview '))
    const root = tempRoot(dir)
    const src = join(dir, 'clip.mkv')
    execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', `testsrc2=duration=${seconds}:size=${size}:rate=24`, '-f', 'lavfi', '-i', `sine=duration=${seconds}`, '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src], { stdio: 'ignore' })
    const events: PreviewProgress[] = []
    const svc = createPreviewService({ ffmpegPath: () => ffmpeg, ffprobePath: () => ffprobe, onProgress: (p) => events.push(p), tempRoot: root })
    return { dir, root, src, svc, events, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
  }

  for (const [label, o] of [['CRF mode', { rateMode: 'crf' as const, crf: 30 }], ['bitrate mode', { rateMode: 'bitrate' as const, videoKbps: 300 }], ['size mode', { rateMode: 'size' as const, targetMB: 2 }]] as const) {
    it(`${label}: sane stats, two PNG frames, temp files gone, original untouched`, async () => {
      const t = setup()
      try {
        const before = readFileSync(t.src), mtime = statSync(t.src).mtimeMs
        const r = await t.svc.start('p1', t.src, opts(o))
        expect(r.ok).toBe(true)
        if (!r.ok) return
        const s = r.stats
        expect(s.sampleSec).toBe(15); expect(s.startSec).toBeCloseTo(16, 1) // 40% of 40 s
        expect(s.durationSec).toBeCloseTo(40, 0)
        expect(s.sampleOutBytes).toBeGreaterThan(1000)
        expect(s.estimatedBytes).toBe(Math.round(s.sampleOutBytes * s.durationSec / s.sampleSec))
        expect(s.percentSaved).not.toBeNull(); expect(s.percentSaved!).toBeLessThan(100)
        expect(s.speedX).toBeGreaterThan(0); expect(s.estimatedEncodeSec).toBeGreaterThan(0)
        expect(s.originalSampleBytes).toBeCloseTo(s.originalBytes * 15 / s.durationSec, -2)
        for (const f of [r.originalFrame, r.compressedFrame]) { expect(f).not.toBeNull(); expect(f!.startsWith('data:image/png;base64,')).toBe(true); expect(pngBytes(f!).subarray(0, 4).equals(PNG)).toBe(true); expect(pngBytes(f!).length).toBeGreaterThan(1000) }
        if (o.rateMode === 'bitrate') expect(s.sampleOutBytes * 8 / 15 / 1000).toBeLessThan(600) // roughly near the 300 kbps target (+audio), not wildly off
        // Size mode: the 15 s sample is encoded at the bitrate of the WHOLE 40 s file, so scaling it up lands near the 2 MB that was asked for.
        if (o.rateMode === 'size') { expect(s.estimatedBytes).toBeGreaterThan(2_000_000 * 0.5); expect(s.estimatedBytes).toBeLessThan(2_000_000 * 1.3) }
        expect(t.events.length).toBeGreaterThan(0)
        expect(left(t.root)).toEqual([]) // sample file removed
        expect(readFileSync(t.src).equals(before)).toBe(true); expect(statSync(t.src).mtimeMs).toBe(mtime)
        expect(t.svc.hasActive()).toBe(false)
      } finally { t.cleanup() }
    })
  }

  it('frames: false skips the two pictures but still measures the sample, and cleans up', async () => {
    const t = setup()
    try {
      const before = readFileSync(t.src)
      const r = await t.svc.start('pf', t.src, opts({ crf: 30 }), { frames: false })
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(r.originalFrame).toBeNull(); expect(r.compressedFrame).toBeNull()
      expect(r.stats.sampleOutBytes).toBeGreaterThan(1000); expect(r.stats.estimatedBytes).toBe(Math.round(r.stats.sampleOutBytes * r.stats.durationSec / r.stats.sampleSec))
      expect(t.events.length).toBeGreaterThan(0) // progress is still reported
      expect(left(t.root)).toEqual([]); expect(readFileSync(t.src).equals(before)).toBe(true)
      // The default (and an explicit true) still give pictures.
      const withFrames = await t.svc.start('pg', t.src, opts({ crf: 30 }), { frames: true })
      expect(withFrames.ok && withFrames.originalFrame).toBeTruthy()
    } finally { t.cleanup() }
  })

  it('a file shorter than 30 s is sampled from 0', async () => {
    const t = setup('320x180', 12)
    try {
      const r = await t.svc.start('p2', t.src, opts())
      expect(r.ok && r.stats.startSec).toBe(0); expect(r.ok && r.stats.sampleSec).toBeCloseTo(12, 0)
    } finally { t.cleanup() }
  })

  it('refuses settings that would not re-encode the file', async () => {
    const t = setup()
    try {
      const copy = await t.svc.start('p3', t.src, opts({ preset: 'same', container: 'mkv' }))
      expect(copy).toMatchObject({ ok: false, cancelled: false }); expect(!copy.ok && copy.message).toMatch(/nothing to preview/)
      expect(left(t.root)).toEqual([])
    } finally { t.cleanup() }
  })

  it('Cancel stops the encode and leaves no temp files; the original is untouched', async () => {
    const t = setup('1280x720', 30)
    try {
      const before = readFileSync(t.src)
      const done = t.svc.start('p4', t.src, opts({ speed: 'slow', crf: 18 }))
      const start = Date.now()
      while (t.events.length === 0 && Date.now() - start < 30_000) await new Promise((r) => setTimeout(r, 20))
      expect(left(t.root).length).toBe(1) // the sample file exists while it encodes
      t.svc.cancel('p4')
      const r = await done
      expect(r).toMatchObject({ ok: false, cancelled: true })
      expect(left(t.root)).toEqual([])
      expect(t.svc.hasActive()).toBe(false)
      expect(readFileSync(t.src).equals(before)).toBe(true)
    } finally { t.cleanup() }
  })

  it('a second preview waits for a cancelled one to finish instead of being refused (React dev double-mount)', async () => {
    const t = setup('640x360', 30)
    try {
      const first = t.svc.start('a', t.src, opts({ speed: 'slow', crf: 18 }))
      t.svc.cancel('a')
      const second = t.svc.start('b', t.src, opts({ crf: 30 }))
      expect(await first).toMatchObject({ ok: false, cancelled: true })
      expect((await second).ok).toBe(true)
      expect(left(t.root)).toEqual([])
    } finally { t.cleanup() }
  }, 60_000)

  it('shutdown cancels a running preview and waits for cleanup', async () => {
    const t = setup('1280x720', 30)
    try {
      const done = t.svc.start('p5', t.src, opts({ speed: 'slow', crf: 18 }))
      const start = Date.now()
      while (t.events.length === 0 && Date.now() - start < 30_000) await new Promise((r) => setTimeout(r, 20))
      await t.svc.shutdown()
      expect(left(t.root)).toEqual([]); expect(await done).toMatchObject({ ok: false, cancelled: true })
    } finally { t.cleanup() }
  })
})
