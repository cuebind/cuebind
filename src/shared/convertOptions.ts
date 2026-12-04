// The one check for a set of Convert & Compress settings. Used by the main process for every convert job and preview request
// (main/services/requestGuards.ts) and for saved presets (shared/presets.ts, via main/services/settings.ts), so a preset read from a
// hand-edited settings.json is held to exactly the same rules as a request from the window. Pure.
import { isFormatId } from './formats'
import { clampTargetMB } from './targetSize'
import type { AudioMode, ConvertOptions, MaxHeight, RateMode, X265Speed } from './types'

const GOALS: readonly ConvertOptions['preset'][] = ['smaller', 'same']
const SPEEDS: readonly X265Speed[] = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow']
const AUDIO_MODES: readonly AudioMode[] = ['auto', 'copy', 'aac']
const RATE_MODES: readonly RateMode[] = ['crf', 'bitrate', 'size']
/** Missing or unknown = Keep original (null), so requests from older code keep working. */
const maxHeightOf = (v: unknown): MaxHeight => (v === 1080 || v === 720 || v === 480 ? v : null)
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null)

/**
 * The settings of a convert job, a preview or a saved preset. Wrong shapes give null; numbers are limited here and again by the builder (kbit/s).
 * Only the known fields are copied, so anything else in the input (an output folder, a list of files, a "move originals" flag) is dropped.
 */
export function sanitizeConvertOptions(raw: unknown): ConvertOptions | null {
  const r = raw as Partial<ConvertOptions> | null
  if (!r || typeof r !== 'object') return null
  const preset = oneOf(GOALS, r.preset), speed = oneOf(SPEEDS, r.speed), audio = oneOf(AUDIO_MODES, r.audio), rateMode = oneOf(RATE_MODES, r.rateMode)
  if (!preset || !speed || !audio || !rateMode || !isFormatId(r.container) || typeof r.keepSubs !== 'boolean') return null
  const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt)
  return {
    preset, container: r.container, rateMode, crf: Math.round(num(r.crf, 0, 51, 23)), videoKbps: num(r.videoKbps, 0, 1e9, NaN), audioKbps: num(r.audioKbps, 0, 1e9, NaN),
    targetMB: clampTargetMB(typeof r.targetMB === 'number' ? r.targetMB : NaN), // missing (an older request) = the default
    speed, audio, keepSubs: r.keepSubs, maxHeight: maxHeightOf(r.maxHeight)
  }
}
