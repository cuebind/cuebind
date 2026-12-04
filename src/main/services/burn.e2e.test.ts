// End-to-end: real ffmpeg proves the burn-in filter escaping works for awkward file names, and that text really gets drawn.
// Skipped automatically if the binaries are not available. Uses resources/bin/*.exe, or set FFMPEG_PATH and FFPROBE_PATH.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildBurnArgs, subtitlesFilter } from '../builders/burn'
import { buildFullArgs } from './command'
import { probeFile } from './ffprobe'
import { runFfmpeg } from './runner'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const SRT = '1\n00:00:00,000 --> 00:00:03,000\nBURNED IN TEXT\n'
const frameHash = (file: string) => execFileSync(ffmpeg, ['-v', 'error', '-ss', '1', '-i', file, '-frames:v', '1', '-f', 'md5', '-'], { encoding: 'utf8' }).trim()

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('burn-in e2e', () => {
  // POSIX allows all of these in file names; the Windows-only ones (drive colon) are covered by the unit tests and the "a:b" case here.
  const NAMES = ['plain.srt', 'with space.srt', "it's.srt", 'a,b.srt', 'a;b.srt', 'a[1].srt', 'a=b.srt', 'a:b.srt', 'ünï çödé.srt', 'a&b #1 100%.srt', 'x.en.srt', '(paren) {brace}.srt']

  it('opens subtitle files whose names contain filter-special characters', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind burn names '))
    try {
      const video = join(dir, 'v.mkv')
      execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x90:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { stdio: 'ignore' })
      const failures: string[] = []
      for (const name of NAMES) {
        const sub = join(dir, name)
        writeFileSync(sub, SRT)
        try { execFileSync(ffmpeg, ['-v', 'error', '-i', video, '-vf', subtitlesFilter(sub), '-frames:v', '1', '-f', 'null', '-'], { stdio: 'pipe' }) }
        catch (e) { failures.push(`${name}: ${String((e as { stderr?: Buffer }).stderr ?? e).split('\n')[0]}`) }
      }
      expect(failures).toEqual([])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('draws the text onto the picture, keeps audio untouched, and writes H.264', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind burn '))
    try {
      const video = join(dir, 'Épisode [1], part 2.mkv')
      execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x180:rate=10', '-f', 'lavfi', '-i', 'sine=duration=3',
        '-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video], { stdio: 'ignore' })
      const sub = join(dir, "Épisode [1], part 2.en.srt"); writeFileSync(sub, SRT)
      const info = await probeFile(ffprobe, video)

      const encode = async (name: string, withSubs: boolean) => {
        const out = join(dir, name)
        const { args } = buildBurnArgs({ video, subtitle: sub, outputPath: out, format: 'mkv', existingSubs: [], existingAudio: info.audio.map((a) => a.codec) })
        if (!withSubs) args.splice(args.indexOf('-vf'), 2) // identical encode, minus the filter
        const res = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(args), durationSec: 3, onProgress: () => {} }).promise
        expect(res.exitCode).toBe(0)
        return out
      }
      const burned = await encode('burned.mkv', true)
      const plain = await encode('plain.mkv', false)

      expect(frameHash(burned)).not.toBe(frameHash(plain)) // same encoder settings: the only difference is the drawn subtitle
      const probed = await probeFile(ffprobe, burned)
      expect(probed.video?.codec).toBe('h264')
      expect(probed.audio[0]?.codec).toBe('aac')
      expect(probed.subtitles).toHaveLength(0) // burned in = part of the picture, not a track
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('burns an ASS file (styled) and an MP4 output works too', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind burn ass '))
    try {
      const video = join(dir, 'v.mp4')
      execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x180:rate=10', '-f', 'lavfi', '-i', 'sine=duration=3',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video], { stdio: 'ignore' })
      const ass = join(dir, 'styled.ass')
      writeFileSync(ass, `[Script Info]\nScriptType: v4.00+\nPlayResX: 320\nPlayResY: 180\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BorderStyle, Outline, Alignment\nStyle: Default,Arial,40,&H0000FFFF,&H00000000,1,2,5\n\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:00.00,0:00:03.00,Default,,0,0,0,,STYLED\n`)
      const out = join(dir, 'out.mp4')
      const { args } = buildBurnArgs({ video, subtitle: ass, outputPath: out, format: 'mp4', existingSubs: [], existingAudio: ['aac'] })
      const res = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(args), durationSec: 3, onProgress: () => {} }).promise
      expect(res.exitCode).toBe(0)
      expect((await probeFile(ffprobe, out)).video?.codec).toBe('h264')
      expect(frameHash(out)).not.toBe(frameHash(video)) // the yellow centred text changed the frame
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
