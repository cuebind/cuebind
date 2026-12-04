// Generates tiny sample videos + subtitles in ./samples for manual testing (uses lavfi testsrc + sine).
// Uses resources/bin/ffmpeg.exe, or FFMPEG_PATH, or `ffmpeg` on PATH.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const bundled = join(root, 'resources', 'bin', 'ffmpeg.exe')
const ffmpeg = process.env.FFMPEG_PATH || (existsSync(bundled) ? bundled : 'ffmpeg')
const out = join(root, 'samples')
mkdirSync(out, { recursive: true })

const srt = (text) => `1\n00:00:00,500 --> 00:00:01,500\n${text}\n\n2\n00:00:01,800 --> 00:00:02,800\nLine two\n`
for (let i = 1; i <= 10; i++) {
  const ep = String(i).padStart(2, '0')
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x180:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', join(out, `Sample.Show.S01E${ep}.1080p.mkv`)])
  // Mix of naming styles on purpose: exact-ish, 1x02, language suffixes, a second language for the first 3 episodes.
  const name = i % 2 ? `Sample.Show.S01E${ep}.1080p.en.srt` : `Sample Show 1x${ep}.eng.srt`
  writeFileSync(join(out, name), srt(`Hello from episode ${i}`))
  if (i <= 3) writeFileSync(join(out, `Sample.Show.S01E${ep}.1080p.es.srt`), srt(`Hola del episodio ${i}`))
}
writeFileSync(join(out, 'Totally Unrelated Name.srt'), srt('I match nothing'))
console.log('Samples written to', out)
