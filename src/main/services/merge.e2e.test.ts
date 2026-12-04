// End-to-end: real ffmpeg, real files. Skipped automatically if the binaries are not available.
// Uses resources/bin/*.exe, or set FFMPEG_PATH and FFPROBE_PATH to full paths.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildMergeArgs } from '../builders/merge'
import { buildFullArgs } from './command'
import { probeFile } from './ffprobe'
import { runFfmpeg } from './runner'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const SRT = (t: string) => `1\n00:00:00,000 --> 00:00:01,000\n${t}\n\n2\n00:00:01,000 --> 00:00:02,000\nSecond\n`

describe.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))('merge pipeline e2e', () => {
  it('adds two subtitle tracks without re-encoding video or audio', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind e2e '))
    try {
      const video = join(dir, 'Episode ü 1.mkv') // spaces + unicode on purpose
      execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine=duration=2',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video])
      const en = join(dir, 'Episode ü 1.en.srt'), es = join(dir, 'Episode ü 1.es.srt')
      writeFileSync(en, SRT('Hello')); writeFileSync(es, SRT('Hola'))

      const before = await probeFile(ffprobe, video)
      const output = join(dir, 'out', 'Episode ü 1_subbed.mkv')
      const { args } = buildMergeArgs({ video, outputPath: output, format: 'mkv',
        existingSubs: before.subtitles.map((s) => ({ index: s.index, codec: s.codec })), existingAudio: before.audio.map((a) => a.codec),
        subs: [{ path: en, language: 'eng', isDefault: true }, { path: es, language: 'spa', isDefault: false }] })
      execFileSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(join(dir, 'out'))})`])

      const res = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(args), durationSec: before.durationSec, onProgress: () => {} }).promise
      expect(res.exitCode).toBe(0)

      const after = await probeFile(ffprobe, output)
      expect(after.subtitles.map((s) => s.language)).toEqual(['eng', 'spa'])
      expect(after.video?.codec).toBe(before.video?.codec) // same codec: stream copy
      expect(after.audio[0]?.codec).toBe(before.audio[0]?.codec)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
