// Test-encode preview maths: which 15 seconds to encode and what the result says about the whole file. Pure.

export const SAMPLE_SECONDS = 15
export interface SampleWindow { startSec: number; durationSec: number }

/**
 * 15 s taken 40% of the way into the file; from the very start if the file is shorter than 30 s (then the sample is
 * at most 15 s, or the whole file when it is shorter). null when the length is unknown.
 */
export function sampleWindow(durationSec: number | null): SampleWindow | null {
  if (durationSec === null || !Number.isFinite(durationSec) || durationSec <= 0) return null
  if (durationSec < 30) return { startSec: 0, durationSec: Math.min(SAMPLE_SECONDS, durationSec) }
  return { startSec: durationSec * 0.4, durationSec: SAMPLE_SECONDS }
}

export interface PreviewMeasure {
  /** Size of the encoded sample file. */
  sampleOutBytes: number
  /** Length of the sample, in seconds. */
  sampleSec: number
  /** Length of the whole video. */
  durationSec: number
  /** Size of the whole original file. */
  originalBytes: number
  /** How long encoding the sample took. */
  elapsedMs: number
}
export interface PreviewEstimate {
  /** Original file size scaled to the sample length ("about"). */
  originalSampleBytes: number
  /** sample output bytes x duration / sample duration */
  estimatedBytes: number
  /** 0..100; negative when the result would be bigger than the original. null if the original size is unknown. */
  percentSaved: number | null
  /** How many seconds of video are encoded per second (measured). */
  speedX: number | null
  /** Total encode time for the whole video, in seconds, from the measured speed. */
  estimatedEncodeSec: number | null
}

export function estimatePreview(m: PreviewMeasure): PreviewEstimate {
  const ratio = m.sampleSec > 0 ? m.durationSec / m.sampleSec : 0
  const estimatedBytes = Math.round(m.sampleOutBytes * ratio)
  const speedX = m.elapsedMs > 0 && m.sampleSec > 0 ? m.sampleSec / (m.elapsedMs / 1000) : null
  return {
    originalSampleBytes: m.durationSec > 0 ? Math.round(m.originalBytes * (m.sampleSec / m.durationSec)) : 0,
    estimatedBytes,
    percentSaved: m.originalBytes > 0 ? (1 - estimatedBytes / m.originalBytes) * 100 : null,
    speedX,
    estimatedEncodeSec: speedX ? m.durationSec / speedX : null
  }
}

/** "about 2 min", "about 1 h 05 min": rough on purpose. */
export function formatApproxDuration(sec: number): string {
  if (sec < 60) return `about ${Math.max(1, Math.round(sec))} s`
  const min = Math.round(sec / 60)
  if (min < 60) return `about ${min} min`
  return `about ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`
}
