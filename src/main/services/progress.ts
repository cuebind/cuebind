import type { JobProgress } from '@shared/types'

/** Parses "HH:MM:SS.micro" (ffmpeg out_time) into seconds; null for "N/A". */
export function parseClock(s: string): number | null {
  const m = /^(-?)(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(s.trim())
  if (!m) return null
  const sec = Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4])
  return m[1] ? -sec : sec
}

/**
 * Incremental parser for `ffmpeg -progress pipe:1`. Output is blocks of key=value lines,
 * each block ending with progress=continue|end. Feed it raw stdout chunks (may split mid-line).
 */
export class ProgressParser {
  private buf = ''
  private cur: Record<string, string> = {}
  constructor(private durationSec: number | null) {}

  push(chunk: string): JobProgress[] {
    const out: JobProgress[] = []
    this.buf += chunk
    const lines = this.buf.split(/\r?\n/)
    this.buf = lines.pop() ?? '' // last piece may be an incomplete line
    for (const line of lines) {
      const i = line.indexOf('=')
      if (i < 0) continue
      const key = line.slice(0, i).trim()
      const val = line.slice(i + 1).trim()
      this.cur[key] = val
      if (key === 'progress') {
        out.push(this.snapshot(val === 'end'))
        this.cur = {}
      }
    }
    return out
  }

  private snapshot(ended: boolean): JobProgress {
    const c = this.cur
    // NB: despite its name, out_time_ms is in microseconds (same as out_time_us).
    const us = Number(c['out_time_us'] ?? c['out_time_ms'])
    let outTimeSec = Number.isFinite(us) ? us / 1e6 : (parseClock(c['out_time'] ?? '') ?? 0)
    outTimeSec = Math.max(0, outTimeSec)

    const speedNum = parseFloat((c['speed'] ?? '').replace('x', ''))
    const speed = Number.isFinite(speedNum) && speedNum > 0 ? speedNum : null

    const d = this.durationSec
    let percent: number | null = d && d > 0 ? Math.min(100, (outTimeSec / d) * 100) : null
    if (ended && percent !== null) percent = 100
    const etaSec = d && speed && !ended ? Math.max(0, (d - outTimeSec) / speed) : ended ? 0 : null
    return { percent, speed, etaSec, outTimeSec }
  }
}
