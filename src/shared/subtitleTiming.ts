// Shifts and stretches subtitle times in SRT, VTT and ASS/SSA text. Pure string work, no file access.
//   newTime = oldTime * speedFactor + offset
// Only the time stamps change. Headers, styles, cue text and line endings stay exactly as they were
// (except that SRT cues are renumbered when some had to be dropped).

export type SubFormat = 'srt' | 'vtt' | 'ass'
export interface Timing { offsetMs: number; speedFactor: number }
export const NO_TIMING: Timing = { offsetMs: 0, speedFactor: 1 }
export const isNoTiming = (t: Timing): boolean => t.offsetMs === 0 && t.speedFactor === 1

export function subtitleFormat(path: string): SubFormat | null {
  const e = /\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase()
  return e === 'srt' ? 'srt' : e === 'vtt' ? 'vtt' : e === 'ass' || e === 'ssa' ? 'ass' : null
}

/** Frame-rate mismatches: the subtitle was timed for `from` fps video and is now used with `to` fps video. */
export const SPEED_PRESETS: { id: string; label: string; factor: number }[] = [
  { id: '25-23976', label: '25 → 23.976 fps', factor: (25 * 1001) / 24000 },
  { id: '23976-25', label: '23.976 → 25 fps', factor: 24000 / 1001 / 25 },
  { id: '24-25', label: '24 → 25 fps', factor: 24 / 25 },
  { id: '25-24', label: '25 → 24 fps', factor: 25 / 24 },
  { id: '30-2997', label: '30 → 29.97 fps', factor: (30 * 1001) / 30000 },
  { id: '2997-30', label: '29.97 → 30 fps', factor: 30000 / 1001 / 30 }
]

/** Keeps values sane: offset within a day, speed between 0.5 and 2 (anything else is treated as "no change"). */
export function sanitizeTiming(t: Partial<Timing> | undefined): Timing {
  const off = typeof t?.offsetMs === 'number' && Number.isFinite(t.offsetMs) ? Math.max(-86_400_000, Math.min(86_400_000, Math.round(t.offsetMs))) : 0
  const sp = typeof t?.speedFactor === 'number' && Number.isFinite(t.speedFactor) && t.speedFactor >= 0.5 && t.speedFactor <= 2 ? t.speedFactor : 1
  return { offsetMs: off, speedFactor: sp }
}

/** newTime = oldTime * speed + offset, in whole milliseconds. */
export const retimeMs = (ms: number, t: Timing): number => Math.round(ms * t.speedFactor + t.offsetMs)

const p2 = (n: number) => String(n).padStart(2, '0')
const p3 = (n: number) => String(n).padStart(3, '0')

/** "0:01:02.345" for the preview table. */
export function formatClock(ms: number): string {
  const t = Math.max(0, Math.round(ms))
  return `${Math.floor(t / 3_600_000)}:${p2(Math.floor((t % 3_600_000) / 60_000))}:${p2(Math.floor((t % 60_000) / 1000))}.${p3(t % 1000)}`
}

// ---------- time stamp parsing ----------
/** SRT "00:01:02,345" / VTT "01:02.345" or "00:01:02.345". Returns ms, or null if it is not a time. */
function parseClock(s: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})$/.exec(s)
  if (!m) return null
  return (Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(m[4]!.padEnd(3, '0'))
}
function formatSrt(ms: number): string {
  return `${p2(Math.floor(ms / 3_600_000))}:${p2(Math.floor((ms % 3_600_000) / 60_000))}:${p2(Math.floor((ms % 60_000) / 1000))},${p3(ms % 1000)}`
}
/** VTT keeps the short "mm:ss.mmm" style when the original used it and the new time is under an hour. */
function formatVtt(ms: number, hadHours: boolean): string {
  const h = Math.floor(ms / 3_600_000)
  return `${h > 0 || hadHours ? `${p2(h)}:` : ''}${p2(Math.floor((ms % 3_600_000) / 60_000))}:${p2(Math.floor((ms % 60_000) / 1000))}.${p3(ms % 1000)}`
}
/** ASS "0:01:02.34" (centiseconds) -> ms. */
function parseAss(s: string): number | null {
  const m = /^\s*(\d+):(\d{2}):(\d{2})[.:](\d{1,2})\s*$/.exec(s)
  return m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(m[4]!.padEnd(2, '0')) * 10 : null
}
function formatAss(cs: number): string {
  return `${Math.floor(cs / 360_000)}:${p2(Math.floor((cs % 360_000) / 6000))}:${p2(Math.floor((cs % 6000) / 100))}.${p2(cs % 100)}`
}

// ---------- line handling that keeps the original line endings ----------
interface Ln { text: string; eol: string }
function splitLines(text: string): Ln[] {
  const parts = text.split(/(\r\n|\n|\r)/)
  const out: Ln[] = []
  for (let i = 0; i < parts.length; i += 2) out.push({ text: parts[i]!, eol: parts[i + 1] ?? '' })
  if (out.length > 1 && out[out.length - 1]!.text === '' && out[out.length - 1]!.eol === '') out.pop() // text ended with a line break
  return out
}
const joinLines = (lines: Ln[]) => lines.map((l) => l.text + l.eol).join('')

// SRT/VTT time line: optional leading spaces, start --> end, optional cue settings (VTT).
const TIME_LINE = /^(\s*)((?:\d+:)?\d{1,2}:\d{2}[,.]\d{1,3})(\s*-->\s*)((?:\d+:)?\d{1,2}:\d{2}[,.]\d{1,3})(.*)$/
const isBlank = (l: Ln) => l.text.trim() === ''

export interface Cue { startMs: number; endMs: number; text: string }
export interface RetimeResult { text: string; cues: number; dropped: number }

const ASS_DEFAULT_FORMAT = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']

interface AssLine { index: number; prefix: string; fields: string[]; startIdx: number; endIdx: number; textIdx: number }
/** Finds the Dialogue lines of the [Events] section and splits them by that section's Format line. */
function assDialogues(lines: Ln[]): AssLine[] {
  const out: AssLine[] = []
  let inEvents = false
  let format = ASS_DEFAULT_FORMAT
  lines.forEach((l, index) => {
    const t = l.text.trim()
    if (/^\[.*\]$/.test(t)) { inEvents = t.toLowerCase() === '[events]'; return }
    if (!inEvents) return
    const f = /^\s*Format:\s*(.*)$/i.exec(l.text)
    if (f) { format = f[1]!.split(',').map((x) => x.trim().toLowerCase()); return }
    const d = /^(\s*Dialogue:\s?)(.*)$/.exec(l.text)
    if (!d) return
    const startIdx = format.indexOf('start'), endIdx = format.indexOf('end')
    if (startIdx < 0 || endIdx < 0) return
    // The last column (Text) may itself contain commas, so only split off the columns before it.
    const fields: string[] = []
    let rest = d[2]!
    for (let k = 0; k < format.length - 1; k++) {
      const c = rest.indexOf(',')
      if (c < 0) return
      fields.push(rest.slice(0, c)); rest = rest.slice(c + 1)
    }
    fields.push(rest)
    out.push({ index, prefix: d[1]!, fields, startIdx, endIdx, textIdx: format.length - 1 })
  })
  return out
}

/** Text of the first cues, for the preview. Tags and line breaks are flattened to one line. */
export function parseCues(text: string, format: SubFormat, limit = Infinity): Cue[] {
  const lines = splitLines(text)
  const cues: Cue[] = []
  if (format === 'ass') {
    for (const d of assDialogues(lines)) {
      if (cues.length >= limit) break
      const s = parseAss(d.fields[d.startIdx]!), e = parseAss(d.fields[d.endIdx]!)
      if (s === null || e === null) continue
      cues.push({ startMs: s, endMs: e, text: d.fields[d.textIdx]!.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, ' / ').trim() })
    }
    return cues
  }
  for (let i = 0; i < lines.length && cues.length < limit; i++) {
    const m = TIME_LINE.exec(lines[i]!.text)
    const s = m ? parseClock(m[2]!) : null, e = m ? parseClock(m[4]!) : null
    if (s === null || e === null) continue
    const body: string[] = []
    for (let j = i + 1; j < lines.length && !isBlank(lines[j]!); j++) body.push(lines[j]!.text.replace(/<[^>]+>/g, '').trim())
    cues.push({ startMs: s, endMs: e, text: body.join(' / ') })
  }
  return cues
}

/** Applies the timing change to the whole text. Cues that end at or before 0 are removed; earlier starts are clamped to 0. */
export function retimeText(text: string, format: SubFormat, timing: Timing): RetimeResult {
  const lines = splitLines(text)
  let cues = 0, dropped = 0

  if (format === 'ass') {
    const remove = new Set<number>()
    for (const d of assDialogues(lines)) {
      const s = parseAss(d.fields[d.startIdx]!), e = parseAss(d.fields[d.endIdx]!)
      if (s === null || e === null) continue
      cues++
      // Centisecond precision: round once, straight to centiseconds.
      const ns = Math.round((s * timing.speedFactor + timing.offsetMs) / 10), ne = Math.round((e * timing.speedFactor + timing.offsetMs) / 10)
      if (ne <= 0) { remove.add(d.index); dropped++; continue }
      const f = [...d.fields]
      f[d.startIdx] = formatAss(Math.max(0, ns)); f[d.endIdx] = formatAss(Math.max(0, ne))
      lines[d.index]!.text = d.prefix + f.join(',')
    }
    return { text: joinLines(lines.filter((_, i) => !remove.has(i))), cues, dropped }
  }

  // SRT / VTT: work block by block (a block is the run of non-blank lines around a time line)
  const remove = new Set<number>()
  for (let i = 0; i < lines.length; i++) {
    const m = TIME_LINE.exec(lines[i]!.text)
    if (!m) continue
    const s = parseClock(m[2]!), e = parseClock(m[4]!)
    if (s === null || e === null) continue
    cues++
    const ns = retimeMs(s, timing), ne = retimeMs(e, timing)
    if (ne <= 0) {
      let a = i, b = i
      while (a > 0 && !isBlank(lines[a - 1]!)) a--
      while (b + 1 < lines.length && !isBlank(lines[b + 1]!)) b++
      for (let k = a; k <= b; k++) remove.add(k)
      if (b + 1 < lines.length) remove.add(b + 1) // the blank line after it (or the one before, for the last cue)
      else if (a > 0) remove.add(a - 1)
      dropped++
      continue
    }
    const fmt = (ms: number, src: string) => (format === 'srt' ? formatSrt(ms) : formatVtt(ms, src.split(':').length === 3))
    lines[i]!.text = `${m[1]}${fmt(Math.max(0, ns), m[2]!)}${m[3]}${fmt(Math.max(0, ne), m[4]!)}${m[5]}`
  }
  let kept = lines.filter((_, i) => !remove.has(i))
  if (dropped > 0 && format === 'srt') {
    // Cue numbers must stay 1, 2, 3... after cues were removed.
    let n = 0
    kept = kept.map((l, i) => {
      if (!TIME_LINE.test(l.text)) return l
      n++
      const prev = kept[i - 1]
      if (prev && /^\s*\d+\s*$/.test(prev.text)) prev.text = String(n)
      return l
    })
  }
  return { text: joinLines(kept), cues, dropped }
}

export interface PreviewCue {
  oldStart: string; oldEnd: string; oldText: string
  newStart: string; newEnd: string; newText: string
  /** The cue would be removed (it ends before the start of the video). */
  removed: boolean
}

/**
 * First cues side by side. `oldText` is the file as it is read today (what a player would show), `newText` is the
 * decoded text the job will use; both have the same structure, so cues are paired by position.
 */
export function previewCues(oldText: string, newText: string, format: SubFormat, timing: Timing, limit = 5): PreviewCue[] {
  const a = parseCues(oldText, format, limit), b = parseCues(newText, format, limit)
  return b.map((nc, i) => {
    const oc = a[i] ?? nc
    const ns = retimeMs(nc.startMs, timing), ne = retimeMs(nc.endMs, timing)
    return {
      oldStart: formatClock(oc.startMs), oldEnd: formatClock(oc.endMs), oldText: oc.text,
      newStart: formatClock(Math.max(0, ns)), newEnd: formatClock(Math.max(0, ne)), newText: nc.text, removed: ne <= 0
    }
  })
}
