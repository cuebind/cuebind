// Which codecs each container can hold, and "can we skip this file?" rules. Pure, shared by UI and main.
// The convert page's decisions come from the conversion planner (planner.ts) so that the UI, the file list and the real
// command can never disagree; the small tables below remain for the older tools (merge, burn, tracks) that only handle MKV/MP4/WebM.
import type { FormatId } from './formats'
import { needsResize, planConversion } from './planner'
import { underTargetReason } from './targetSize'
import type { MaxHeight, MediaInfo, RateMode } from './types'

export type Container = 'mkv' | 'mp4' | 'webm'
export type ConvertPreset = 'smaller' | 'same'

const VIDEO: Record<Container, Set<string> | null> = {
  mkv: null, // Matroska holds practically anything
  mp4: new Set(['h264', 'hevc', 'av1', 'mpeg4', 'mpeg2video', 'vp9']),
  webm: new Set(['vp8', 'vp9', 'av1'])
}
const AUDIO: Record<Container, Set<string> | null> = {
  mkv: null,
  mp4: new Set(['aac', 'ac3', 'eac3', 'mp3', 'mp2', 'opus', 'flac', 'alac']),
  webm: new Set(['opus', 'vorbis'])
}
export const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'subviewer', 'microdvd'])

export const videoOk = (c: Container, codec: string): boolean => !VIDEO[c] || VIDEO[c]!.has(codec)
export const audioOk = (c: Container, codec: string): boolean => !AUDIO[c] || AUDIO[c]!.has(codec)

/** Container implied by a file's extension (ffprobe reports mkv and webm identically). Only the three older containers; see formatOfPath for all. */
export function extContainer(path: string): Container | null {
  const e = /\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase()
  if (e === 'mkv') return 'mkv'
  if (e === 'mp4' || e === 'm4v' || e === 'mov') return 'mp4'
  if (e === 'webm') return 'webm'
  return null
}

/** The settings of a conversion that decide what is copied. Defaults match the page's defaults. */
export interface SkipOptions { audio?: 'auto' | 'copy' | 'aac'; keepSubs?: boolean; maxHeight?: MaxHeight; rateMode?: RateMode; targetMB?: number }

/** Reason to offer skipping this file for the chosen goal, or null if there is work to do. */
export function skipReason(info: MediaInfo, preset: ConvertPreset, container: FormatId, o: SkipOptions = {}): string | null {
  const sizeMode = o.rateMode === 'size'
  if (sizeMode) {
    // Target file size: a file that already weighs the target or less has nothing to gain. Only when its video would be re-encoded:
    // a file that is merely copied (a format change) is not about size at all, and must not be skipped for being small.
    const plan = planConversion(info, container, { preset, audio: o.audio ?? 'auto', keepSubs: o.keepSubs ?? true, maxHeight: o.maxHeight ?? null })
    const under = underTargetReason(info.sizeBytes, o.targetMB ?? Number.NaN)
    if (under && plan.video?.action === 'encode') return under
  }
  // A resolution cap that really shrinks the picture is work to do, even for a file that is already H.265.
  // In size mode an H.265 file that is over the target is work to do as well: that is the very thing the person asked for.
  if (preset === 'smaller' && info.video?.codec === 'hevc') return needsResize(info, o.maxHeight) || sizeMode ? null : 'Already H.265'
  if (preset === 'same') {
    // Same quality: nothing to do only when the file already is this format and every stream fits as it is.
    return planConversion(info, container, { preset, audio: o.audio ?? 'auto', keepSubs: o.keepSubs ?? true, maxHeight: o.maxHeight ?? null }).fileLevelSkip
  }
  return null
}

/**
 * Will these settings re-encode the video of this file? Asks the planner, so it agrees with buildConvertArgs by construction:
 * "smaller" always does, "same quality" only when the video cannot be copied into the target format.
 */
export function willReencodeVideo(info: MediaInfo, preset: ConvertPreset, container: FormatId, maxHeight: MaxHeight = null): boolean {
  if (preset !== 'same') return true
  const plan = planConversion(info, container, { preset, audio: 'auto', keepSubs: true, maxHeight })
  return plan.error ? true : plan.video?.action === 'encode'
}
