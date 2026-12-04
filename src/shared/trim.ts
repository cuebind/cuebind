// Batch trim maths: time parsing and the per-file check. Pure.

/** "mm:ss", "h:mm:ss" or plain seconds, with optional decimals on the seconds ("1:05.5"). Empty = 0. null = not a valid time. */
export function parseTrimTime(text: string): number | null {
  const t = text.trim()
  if (t === '') return 0
  const m = /^(?:(\d+):)?(\d+):(\d{2}(?:\.\d+)?)$|^(\d+(?:\.\d+)?)$/.exec(t)
  if (!m) return null
  if (m[4] !== undefined) return Number(m[4])
  const h = Number(m[1] ?? 0), min = Number(m[2]), sec = Number(m[3])
  if (sec >= 60) return null
  if (m[1] !== undefined && min >= 60) return null // in h:mm:ss the minutes must be below 60
  return h * 3600 + min * 60 + sec
}

/** "m:ss" or "h:mm:ss" with tenths when needed. */
export function formatTrimTime(sec: number): string {
  const s = Math.max(0, sec)
  const whole = Math.floor(s), frac = Math.round((s - whole) * 10)
  const [w, f] = frac === 10 ? [whole + 1, 0] : [whole, frac]
  const h = Math.floor(w / 3600), m = Math.floor((w % 3600) / 60), r = w % 60
  const body = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
  return f ? `${body}.${f}` : body
}

export type TrimCheck =
  | { ok: true; newDurationSec: number }
  | { ok: false; reason: 'unknown-duration' | 'too-short'; message: string }

/** Does the cut fit inside this file? The new length is what progress and the size estimate use. */
export function checkTrim(durationSec: number | null, startSec: number, endSec: number): TrimCheck {
  if (durationSec === null || !Number.isFinite(durationSec) || durationSec <= 0) {
    return { ok: false, reason: 'unknown-duration', message: 'Cuebind could not find the length of this video, so it cannot be trimmed.' }
  }
  if (startSec + endSec >= durationSec) {
    return { ok: false, reason: 'too-short', message: `the video is only ${formatTrimTime(durationSec)} long, so cutting ${formatTrimTime(startSec + endSec)} would leave nothing. Skipped.` }
  }
  return { ok: true, newDurationSec: durationSec - startSec - endSec }
}
