// The renderer is trusted code, but IPC input is still checked: wrong types or silly numbers become a clear "no" instead of a crash.
import { AUDIO_TARGETS, isAudioTargetId } from '@shared/formats'
import { canonicalLanguage } from '@shared/tracks'
import { sanitizeConvertOptions } from '@shared/convertOptions'
import type { AudioRequest, ConvertPlan, PreviewFlags, TracksRequest, TrimRequest } from '@shared/types'

// The check for a set of convert settings lives in shared/convertOptions.ts because saved presets use it too. Re-exported so callers here do not change.
export { sanitizeConvertOptions }

const strings = (v: unknown, max = 5000): string[] | null => (Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length > 0) ? (v as string[]) : null)

export function sanitizeTracksRequest(raw: unknown): TracksRequest | null {
  const r = raw as Partial<TracksRequest> | null
  if (!r || typeof r !== 'object' || typeof r.outputDir !== 'string' || r.outputDir === '') return null
  const inputs = strings(r.inputs), keepAudio = strings(r.keepAudio, 200) ?? [], keepSubs = strings(r.keepSubs, 200) ?? []
  if (!inputs) return null
  const pref = (v: unknown, allowNone: boolean): string | null =>
    typeof v === 'string' && v !== '' ? (allowNone && v === 'none' ? 'none' : canonicalLanguage(v)) : null
  return {
    outputDir: r.outputDir, inputs, keepAudio: keepAudio.map(canonicalLanguage), keepSubs: keepSubs.map(canonicalLanguage),
    preferredAudio: pref(r.preferredAudio, false), preferredSub: pref(r.preferredSub, true)
  }
}

export function sanitizeTrimRequest(raw: unknown): TrimRequest | null {
  const r = raw as Partial<TrimRequest> | null
  if (!r || typeof r !== 'object' || typeof r.outputDir !== 'string' || r.outputDir === '') return null
  const inputs = strings(r.inputs)
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 7 * 24 * 3600 ? v : null)
  const startSec = num(r.startSec), endSec = num(r.endSec)
  if (!inputs || startSec === null || endSec === null) return null
  return { outputDir: r.outputDir, inputs, startSec, endSec, mode: r.mode === 'exact' ? 'exact' : 'fast' }
}

export function sanitizeAudioRequest(raw: unknown): AudioRequest | null {
  const r = raw as Partial<AudioRequest> | null
  if (!r || typeof r !== 'object' || typeof r.outputDir !== 'string' || r.outputDir === '') return null
  const inputs = strings(r.inputs)
  if (!inputs || !isAudioTargetId(r.target)) return null
  // A bit rate the format does not offer (or none) means "the format's own default", decided by the planner.
  const kbps = typeof r.kbps === 'number' && (AUDIO_TARGETS[r.target].kbpsChoices as readonly number[]).includes(r.kbps) ? r.kbps : null
  const track = typeof r.track === 'string' && r.track !== '' ? canonicalLanguage(r.track) : null
  return { outputDir: r.outputDir, inputs, target: r.target, kbps, track, reencode: r.reencode === true }
}

export function sanitizeConvertPlan(raw: unknown): ConvertPlan | null {
  const options = sanitizeConvertOptions(raw)
  const r = raw as Partial<ConvertPlan> | null
  if (!options || !r || typeof r.outputDir !== 'string' || r.outputDir === '') return null
  const inputs = strings(r.inputs)
  return inputs ? { ...options, outputDir: r.outputDir, inputs, ...(r.trashOriginals === true ? { trashOriginals: true } : {}) } : null
}

/** Options of a test encode. Only an explicit `false` turns the pictures off; anything else (missing, wrong type) keeps them. */
export function sanitizePreviewFlags(raw: unknown): Required<PreviewFlags> {
  const r = raw as Partial<PreviewFlags> | null
  return { frames: !(r && typeof r === 'object' && r.frames === false) }
}

export const BAD_REQUEST = { queued: 0, warnings: [], errors: ['Cuebind could not understand that request. Please try again.'] }
