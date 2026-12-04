// Track stripper logic: which languages a set of files has, and which streams of one file to keep. Pure, no file access.
import { LANGUAGES, fileName } from './matcher'
import { TEXT_SUBS, extContainer, type Container } from './compat'
import type { MediaInfo, StreamDetail } from './types'

const ALIAS = new Map<string, string>(LANGUAGES.flatMap(([code, , al]) => [[code, code] as [string, string], ...al.map((a) => [a, code] as [string, string])]))
const UNKNOWN = new Set(['', 'und', 'zxx', 'mul', 'mis', 'undetermined'])

/** One code per language: "en", "eng" and "English" all become "eng"; nothing known becomes "und". */
export function canonicalLanguage(tag: string | null | undefined): string {
  const t = (tag ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? ''
  if (UNKNOWN.has(t)) return 'und'
  return ALIAS.get(t) ?? t
}
export function languageLabel(code: string): string {
  if (code === 'und') return 'Unknown'
  return LANGUAGES.find(([c]) => c === code)?.[1] ?? code.toUpperCase()
}

export interface LangCount { code: string; label: string; files: number }
export interface TrackSummary { audio: LangCount[]; subs: LangCount[] }

/** Each language found with the number of FILES that have it (a file with two English tracks counts once). Known languages first, unknown last. */
export function summarizeTracks(infos: (MediaInfo | null | undefined)[]): TrackSummary {
  const count = (pick: (s: StreamDetail) => boolean): LangCount[] => {
    const per = new Map<string, number>()
    for (const info of infos) {
      const langs = new Set((info?.streams ?? []).filter(pick).map((s) => canonicalLanguage(s.language)))
      for (const l of langs) per.set(l, (per.get(l) ?? 0) + 1)
    }
    return [...per].map(([code, files]) => ({ code, label: languageLabel(code), files }))
      .sort((a, b) => (a.code === 'und' ? 1 : b.code === 'und' ? -1 : b.files - a.files || a.label.localeCompare(b.label)))
  }
  return { audio: count((s) => s.type === 'audio'), subs: count((s) => s.type === 'subtitle') }
}

export interface TrackSelection {
  keepAudio: string[]
  keepSubs: string[]
  preferredAudio: string | null
  /** language, 'none' (clear every subtitle default) or null (leave the flags as they are) */
  preferredSub: string | null
}

export interface PlannedTrack {
  index: number
  codec: string
  language: string
  /** true/false = set or clear the default flag; null = leave as is */
  makeDefault: boolean | null
}
export interface TracksPlan {
  container: Container
  /** File extension to use for the output, with the dot. */
  ext: string
  video: number[]
  audio: PlannedTrack[]
  subs: PlannedTrack[]
  removedAudio: number
  removedSubs: number
  warnings: string[]
  /** Reason to leave this file alone, or null when there is something to do. */
  skip: string | null
}

/** MP4 and MKV keep their container; WebM stays WebM; anything else (AVI, TS) becomes MKV. */
export function trackContainer(path: string): { container: Container; ext: string; changed: boolean } {
  const c = extContainer(path)
  if (c === 'mkv') return { container: 'mkv', ext: '.mkv', changed: false }
  if (c === 'webm') return { container: 'webm', ext: '.webm', changed: false }
  if (c === 'mp4') return { container: 'mp4', ext: /\.m4v$/i.test(path) ? '.m4v' : /\.mov$/i.test(path) ? '.mov' : '.mp4', changed: false }
  return { container: 'mkv', ext: '.mkv', changed: true }
}

/** Can the container hold this subtitle codec when it is just copied or (for text) converted? */
function subKept(container: Container, codec: string): boolean {
  if (container === 'mkv') return true
  if (container === 'mp4') return TEXT_SUBS.has(codec)
  return codec === 'webvtt'
}

/**
 * Chooses the streams to keep. Rules: video is always kept; a file never ends up without audio (if none of the kept
 * languages exist in it, its original default audio stays, with a warning); the first kept track of the preferred
 * language becomes the default and the other kept tracks lose the flag.
 */
export function planTracks(info: MediaInfo, sel: TrackSelection): TracksPlan {
  const name = fileName(info.path)
  const warnings: string[] = []
  const { container, ext, changed } = trackContainer(info.path)
  if (changed) warnings.push(`${name}: this format cannot be edited in place, so the result is saved as MKV.`)
  const streams = info.streams ?? []
  const lang = (s: StreamDetail) => canonicalLanguage(s.language)

  const allAudio = streams.filter((s) => s.type === 'audio')
  const allSubs = streams.filter((s) => s.type === 'subtitle')

  let keepA = allAudio.filter((s) => sel.keepAudio.includes(lang(s)))
  if (keepA.length === 0 && allAudio.length > 0) {
    const fallback = allAudio.find((s) => s.isDefault) ?? allAudio[0]!
    keepA = [fallback]
    warnings.push(`${name}: none of the audio languages you kept are in this file, so its original main audio (${languageLabel(lang(fallback))}) was kept.`)
  }
  let keepS = allSubs.filter((s) => sel.keepSubs.includes(lang(s)))
  const unfit = keepS.filter((s) => !subKept(container, s.codec))
  if (unfit.length) {
    keepS = keepS.filter((s) => subKept(container, s.codec))
    warnings.push(`${name}: ${unfit.length} subtitle track(s) cannot be stored in ${container.toUpperCase()} and were left out.`)
  }
  if (container === 'mp4' && keepS.some((s) => s.codec === 'ass' || s.codec === 'ssa')) warnings.push(`${name}: styled ASS/SSA subtitles lose their formatting in MP4.`)

  // Default flags: the first kept track of the preferred language gets it; every other kept track loses it.
  const flags = (kept: StreamDetail[], preferred: string | null, forceOne: boolean): (boolean | null)[] => {
    if (preferred === 'none') return kept.map(() => false)
    const first = preferred ? kept.findIndex((s) => lang(s) === preferred) : -1
    if (first >= 0) return kept.map((_, i) => i === first)
    // No (matching) preference: leave the flags alone, but audio must still have one default.
    if (forceOne && kept.length > 0 && !kept.some((s) => s.isDefault)) return kept.map((_, i) => (i === 0 ? true : null))
    return kept.map(() => null)
  }
  const fa = flags(keepA, sel.preferredAudio, true), fs = flags(keepS, sel.preferredSub, false)
  const track = (kept: StreamDetail[], f: (boolean | null)[]): PlannedTrack[] => kept.map((s, i) => ({ index: s.index, codec: s.codec, language: lang(s), makeDefault: f[i]! }))
  const audio = track(keepA, fa), subs = track(keepS, fs)

  const removedAudio = allAudio.length - keepA.length, removedSubs = allSubs.length - keepS.length
  const flagChange = [...audio.map((t, i) => [t, keepA[i]!] as const), ...subs.map((t, i) => [t, keepS[i]!] as const)]
    .some(([t, s]) => t.makeDefault !== null && t.makeDefault !== s.isDefault)
  const skip = removedAudio === 0 && removedSubs === 0 && !flagChange && !changed ? 'Nothing to change: every track is already kept.' : null

  return {
    container, ext, video: streams.filter((s) => s.type === 'video').map((s) => s.index), audio, subs,
    removedAudio, removedSubs, warnings, skip
  }
}
