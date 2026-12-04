// Sanity-checks the bundled FFmpeg before it gets packaged: both exes run, the build is GPL, and every encoder
// Cuebind's command builders use is present. Runs automatically from fetch-ffmpeg.mjs (so before `npm run dist`).
// CLI:  node scripts/check-ffmpeg.mjs        (checks resources/bin/*.exe, or FFMPEG_PATH / FFPROBE_PATH)
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadFormats } from './lib/load-formats.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Encoders used by src/main/builders (video: libx265, libx264; audio: aac, libopus; subtitles: mov_text, srt, ass, webvtt)
 *  and by previews (png: thumbnails and the test-encode comparison frames). */
export const REQUIRED_ENCODERS = ['libx265', 'libx264', 'aac', 'libopus', 'mov_text', 'srt', 'ass', 'webvtt', 'png']

/** Filters used by src/main/builders: `subtitles` (burn-in) needs libass; `scale` makes the preview pictures and even-sized video. */
export const REQUIRED_FILTERS = ['subtitles', 'scale', 'yadif']

/** Output formats that MUST work in a shipped build (the others are only reported, the app then shows them as unavailable). */
export const REQUIRED_FORMATS = ['mp4', 'mkv', 'webm', 'mov', 'avi']

const run = (exe, args) => execFileSync(exe, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })

/**
 * Names listed by `-encoders`, `-muxers` or `-demuxers`. Encoder lines look like " V....D libx264  text" (6 flag characters); muxer lines
 * like "  E mp4  text" (a D/space flag, then E). Shared with list-formats.mjs.
 */
export function listNames(ffmpeg, what) {
  // encoder names start with a letter or digit: skips the legend line "V..... = Video". Muxers: " E mp4" or " DE mov"; demuxers: " D  avi" or " DE mov".
  const re = what === 'encoders' ? /^\s[VAS][A-Z.]{5}\s+([A-Za-z0-9][\w.-]*)/ : what === 'muxers' ? /^\s[D ]E\s+(\S+)/ : /^\sD[ E]\s+(\S+)/
  const names = new Set()
  for (const line of run(ffmpeg, ['-hide_banner', `-${what}`]).split(/\r?\n/)) { const m = re.exec(line); if (m) for (const n of m[1].split(',')) names.add(n) }
  return names
}

/** Returns { ok, problems, notes, version }. Never throws. `notes` lists optional formats this build cannot make (informational). */
export function checkBinaries(ffmpeg, ffprobe, formats = null) {
  const problems = []
  const notes = []
  let version = ''
  for (const [label, p] of [['ffmpeg', ffmpeg], ['ffprobe', ffprobe]]) {
    if (!existsSync(p)) problems.push(`${label} not found at ${p}`)
  }
  if (problems.length) return { ok: false, problems, notes, version }
  try {
    const out = run(ffmpeg, ['-hide_banner', '-version'])
    version = out.split(/\r?\n/)[0] ?? ''
    // GPL is required for libx265; a non-GPL build would also be incompatible with our GPL-3.0 licensing story.
    if (!out.includes('--enable-gpl')) problems.push('this FFmpeg build is not a GPL build (missing --enable-gpl)')
    if (!out.includes('--enable-libx265')) problems.push('this FFmpeg build has no libx265 (H.265 compression would not work)')
    if (!out.includes('--enable-libass')) problems.push('this FFmpeg build has no libass (burning subtitles into the picture would not work)')
  } catch (e) { problems.push(`ffmpeg would not start: ${String(e.message).split('\n')[0]}`) }
  try {
    const enc = run(ffmpeg, ['-hide_banner', '-encoders'])
    for (const name of REQUIRED_ENCODERS) {
      // Encoder lines look like " V....D libx265   description"
      if (!new RegExp(`^\\s[A-Z.]{6}\\s+${name}\\s`, 'm').test(enc)) problems.push(`missing encoder: ${name}`)
    }
  } catch (e) { problems.push(`could not list encoders: ${String(e.message).split('\n')[0]}`) }
  try {
    for (const name of REQUIRED_FILTERS) {
      // Ask FFmpeg about the filter directly instead of parsing the long `-filters` table, whose column
      // layout can differ between builds. A known filter prints "Filter <name>", an unknown one prints
      // "Unknown filter '<name>'". Help text can go to stdout or stderr depending on the build, so read both.
      const r = spawnSync(ffmpeg, ['-hide_banner', '-h', `filter=${name}`], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
      const text = `${r.stdout ?? ''}\n${r.stderr ?? ''}`
      if (!new RegExp(`^\\s*Filter ${name}\\b`, 'mi').test(text)) problems.push(`missing filter: ${name}`)
    }
  } catch (e) { problems.push(`could not check filters: ${String(e.message).split('\n')[0]}`) }
  // Output formats: the core ones are required, the rest are reported only. `formats` is src/shared/formats.ts (loaded lazily by the CLI).
  if (formats) {
    try {
      const caps = { encoders: listNames(ffmpeg, 'encoders'), muxers: listNames(ffmpeg, 'muxers') }
      for (const id of formats.FORMAT_IDS) {
        const a = formats.formatAvailability(id, caps)
        if (a.ok) continue
        const line = `${formats.FORMATS[id].label}: missing ${a.missing.join(', ')}`
        if (REQUIRED_FORMATS.includes(id)) problems.push(`required output format unavailable - ${line}`)
        else notes.push(`optional format unavailable - ${line}`)
      }
      // Audio-only targets for Edit > Audio (MP3, AAC, FLAC, Opus): reported only, never required. The app shows a missing one as unavailable.
      for (const id of formats.AUDIO_TARGET_IDS ?? []) {
        const a = formats.audioTargetAvailability(id, caps)
        if (!a.ok) notes.push(`optional audio format unavailable - ${formats.AUDIO_TARGETS[id].label}: missing ${a.missing.join(', ')}`)
      }
    } catch (e) { problems.push(`could not check output formats: ${String(e.message).split('\n')[0]}`) }
  }
  // Input types: the readers for the original seven extensions are required, the others are reported only.
  if (formats?.input) {
    try {
      const readers = listNames(ffmpeg, 'demuxers')
      for (const ext of formats.input.VIDEO_EXT) {
        const need = formats.input.INPUT_DEMUXER[ext]
        if (readers.has(need)) continue
        const line = `.${ext} files (reader "${need}")`
        if (formats.input.CORE_VIDEO_EXT.includes(ext)) problems.push(`required input type unreadable - ${line}`)
        else notes.push(`optional input type unreadable - ${line}`)
      }
    } catch (e) { problems.push(`could not check input types: ${String(e.message).split('\n')[0]}`) }
  }
  try { run(ffprobe, ['-hide_banner', '-version']) }
  catch (e) { problems.push(`ffprobe would not start: ${String(e.message).split('\n')[0]}`) }
  return { ok: problems.length === 0, problems, notes, version }
}

export function defaultPaths() {
  return {
    ffmpeg: process.env.FFMPEG_PATH || join(root, 'resources', 'bin', 'ffmpeg.exe'),
    ffprobe: process.env.FFPROBE_PATH || join(root, 'resources', 'bin', 'ffprobe.exe')
  }
}

// Run as a script (not when imported by fetch-ffmpeg.mjs).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { ffmpeg, ffprobe } = defaultPaths()
  let formats = null
  try { formats = await loadFormats() } catch (e) { console.warn(`[check-ffmpeg] output formats not checked: ${e.message.split('\n')[0]}`) }
  const r = checkBinaries(ffmpeg, ffprobe, formats)
  for (const n of r.notes) console.warn(`[check-ffmpeg] note: ${n}`)
  if (r.ok) console.log(`[check-ffmpeg] OK: ${r.version}`)
  else {
    console.error('[check-ffmpeg] PROBLEMS:\n - ' + r.problems.join('\n - '))
    process.exit(1)
  }
}
