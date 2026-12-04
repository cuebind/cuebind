import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { THUMB_WIDTH, createThumbnailService, seekFor, thumbnailArgs } from './thumbnail'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')

describe('thumbnail args', () => {
  it('seeks before the input, grabs one frame and writes PNG to stdout', () => {
    const a = thumbnailArgs('C:\\My Videos\\ü file.mkv', 12.345)
    expect(a.indexOf('-ss')).toBeLessThan(a.indexOf('-i'))
    expect(a[a.indexOf('-ss') + 1]).toBe('12.35')
    expect(a[a.indexOf('-i') + 1]).toBe('C:\\My Videos\\ü file.mkv') // untouched: args array, no shell quoting
    expect(a).toEqual(expect.arrayContaining(['-frames:v', '1', '-c:v', 'png', 'pipe:1', `scale=${THUMB_WIDTH}:-2`]))
  })
  it('picks a sensible moment', () => {
    expect(seekFor(1000)).toBe(100)
    expect(seekFor(3 * 3600)).toBe(120) // capped
    expect(seekFor(10)).toBe(1)
    expect(seekFor(null)).toBe(5)
    expect(seekFor(0)).toBe(5)
    expect(seekFor(NaN)).toBe(5)
  })
})

describe.skipIf(!existsSync(ffmpeg))('thumbnail service (real ffmpeg)', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind thumb '))
    const video = join(dir, 'Clip ü [1].mkv') // spaces, unicode, brackets
    execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x180:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { stdio: 'ignore' })
    let runs = 0
    const svc = createThumbnailService({ ffmpegPath: () => { runs++; return ffmpeg } })
    return { dir, video, svc, runs: () => runs }
  }

  it('returns a real PNG data URL at the thumbnail width', async () => {
    const t = setup()
    try {
      const url = await t.svc.get(t.video, 2)
      expect(url).toMatch(/^data:image\/png;base64,/)
      const png = Buffer.from(url!.split(',')[1]!, 'base64')
      expect(png.readUInt32BE(16)).toBe(THUMB_WIDTH) // IHDR width
      expect(png.readUInt32BE(20)).toBe(90) // 320x180 scaled to 160 wide
    } finally { rmSync(t.dir, { recursive: true, force: true }) }
  })

  it('falls back to the start when the duration hint puts the seek past the end', async () => {
    const t = setup()
    try { expect(await t.svc.get(t.video, 5000)).toMatch(/^data:image\/png/) } // would seek to 120 s in a 2 s clip
    finally { rmSync(t.dir, { recursive: true, force: true }) }
  })

  it('caches: the second request does not run ffmpeg again, and concurrent ones share one run', async () => {
    const t = setup()
    try {
      const [a, b] = await Promise.all([t.svc.get(t.video, 2), t.svc.get(t.video, 2)])
      expect(a).toBe(b)
      expect(t.runs()).toBe(1)
      await t.svc.get(t.video, 2)
      expect(t.runs()).toBe(1)
    } finally { rmSync(t.dir, { recursive: true, force: true }) }
  })

  it('gives null (never throws) for missing files, non-video files and garbage', async () => {
    const t = setup()
    try {
      const txt = join(t.dir, 'notes.mkv'); writeFileSync(txt, 'this is not a video')
      expect(await t.svc.get(join(t.dir, 'nope.mkv'), null)).toBeNull()
      expect(await t.svc.get(txt, null)).toBeNull()
    } finally { rmSync(t.dir, { recursive: true, force: true }) }
  })

  it('makes a new thumbnail when the file changes', async () => {
    const t = setup()
    try {
      const before = await t.svc.get(t.video, 2)
      execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc2=duration=2:size=320x180:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', t.video], { stdio: 'ignore' })
      const after = await t.svc.get(t.video, 2)
      expect(after).not.toBe(before)
      expect(t.runs()).toBe(2)
    } finally { rmSync(t.dir, { recursive: true, force: true }) }
  })
})
