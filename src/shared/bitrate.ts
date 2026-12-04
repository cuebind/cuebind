// Limits and maths for the "target bitrate" option. Pure, shared by the UI (inputs, size estimate) and the command builder.

export interface KbpsRange { min: number; max: number; default: number }
export const VIDEO_KBPS: KbpsRange = { min: 200, max: 50_000, default: 2500 }
export const AUDIO_KBPS: KbpsRange = { min: 64, max: 512, default: 192 }

/** The audio bitrates the Convert page offers, and the range the quality slider covers. Saved presets are snapped to these so they can always be shown. */
export const AUDIO_CHOICES: readonly number[] = [64, 96, 128, 160, 192, 256, 320]
export const CRF_RANGE = { min: 18, max: 32 } as const

/** Whole kbit/s within the allowed range. Anything that is not a number falls back to the default, so bad input never reaches ffmpeg. */
export function clampKbps(value: number, range: KbpsRange): number {
  const n = Number.isFinite(value) ? Math.round(value) : range.default
  return Math.min(range.max, Math.max(range.min, n))
}

/** Rough output size for a given duration and bitrates (kbit/s -> bytes). Container overhead is ignored. */
export function estimateBytes(durationSec: number, videoKbps: number, audioKbps: number): number {
  return Math.round((durationSec * (videoKbps + audioKbps) * 1000) / 8)
}

/** The offered audio bitrate closest to `value` (the default for anything that is not a number). */
export function nearestAudioKbps(value: number): number {
  if (!Number.isFinite(value)) return AUDIO_KBPS.default
  return AUDIO_CHOICES.reduce((best, k) => (Math.abs(k - value) < Math.abs(best - value) ? k : best), AUDIO_CHOICES[0]!)
}
