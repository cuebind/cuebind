import { basename } from 'node:path'
import { readFlags } from '@shared/inputFormats'
import { audioOk, TEXT_SUBS } from '@shared/compat'

export interface MergeSub { path: string; language: string; isDefault: boolean }
export interface MergeInput {
  video: string
  subs: MergeSub[]
  outputPath: string
  format: 'mkv' | 'mp4'
  /** Subtitle streams already inside the video (stream index within the input file + codec). */
  existingSubs: { index: number; codec: string }[]
  /** Codec names of the video's audio streams, in order. */
  existingAudio: string[]
}
export interface MergeBuild { args: string[]; warnings: string[] }

const isAss = (p: string) => /\.(ass|ssa)$/i.test(p)
/** Encoder per new subtitle file: srt/vtt -> srt, ass/ssa -> ass (MKV). */
const mkvSubCodec = (p: string) => (isAss(p) ? 'ass' : 'srt')

/**
 * Builds ffmpeg args (without global flags / ffmpeg path) to add external subtitles as soft tracks.
 * Video and audio are always stream-copied; only subtitles are converted.
 */
export function buildMergeArgs(input: MergeInput): MergeBuild {
  const { video, outputPath, format } = input
  const warnings: string[] = []
  // Only one default track is allowed: keep the first one flagged.
  const firstDefault = input.subs.findIndex((s) => s.isDefault)
  const subs = input.subs.map((s, i) => ({ ...s, isDefault: i === firstDefault }))
  const anyDefault = firstDefault >= 0
  const args: string[] = [...readFlags(video), '-i', video, ...subs.flatMap((s) => ['-i', s.path])]

  if (format === 'mkv') {
    const keptCount = input.existingSubs.length // `-map 0` keeps every existing subtitle stream, in order
    args.push('-map', '0', ...subs.flatMap((_, i) => ['-map', String(i + 1)]), '-c', 'copy')
    // If the user picked a new default, clear the flag on the subtitle tracks that were already there.
    if (anyDefault) for (let j = 0; j < keptCount; j++) args.push(`-disposition:s:${j}`, '0')
    subs.forEach((s, i) => {
      const n = keptCount + i // output subtitle index: existing tracks come first
      args.push(`-c:s:${n}`, mkvSubCodec(s.path), `-metadata:s:s:${n}`, `language=${s.language}`,
        `-disposition:s:${n}`, s.isDefault ? 'default' : '0')
    })
  } else {
    // MP4 only holds text subtitles as mov_text; bitmap tracks (PGS/VobSub) cannot be kept.
    const kept = input.existingSubs.filter((s) => TEXT_SUBS.has(s.codec))
    const dropped = input.existingSubs.length - kept.length
    if (dropped > 0) warnings.push(`${basename(video)}: ${dropped} picture-based subtitle track(s) cannot be stored in MP4 and were left out.`)
    if (subs.some((s) => isAss(s.path)) || input.existingSubs.some((s) => s.codec === 'ass' || s.codec === 'ssa'))
      warnings.push(`${basename(video)}: styled ASS/SSA subtitles lose their formatting in MP4.`)
    // 0:V = video streams excluding cover art
    args.push('-map', '0:V', '-map', '0:a?', ...kept.flatMap((s) => ['-map', `0:${s.index}`]),
      ...subs.flatMap((_, i) => ['-map', String(i + 1)]), '-c:v', 'copy', '-c:a', 'copy')
    input.existingAudio.forEach((codec, k) => {
      if (!audioOk('mp4', codec)) {
        args.push(`-c:a:${k}`, 'aac', `-b:a:${k}`, '192k')
        warnings.push(`${basename(video)}: audio track ${k + 1} (${codec}) is not MP4-compatible and was converted to AAC.`)
      }
    })
    args.push('-c:s', 'mov_text')
    if (anyDefault) for (let j = 0; j < kept.length; j++) args.push(`-disposition:s:${j}`, '0')
    subs.forEach((s, i) => {
      const n = kept.length + i
      args.push(`-metadata:s:s:${n}`, `language=${s.language}`, `-disposition:s:${n}`, s.isDefault ? 'default' : '0')
    })
    args.push('-movflags', '+faststart')
  }
  args.push(outputPath)
  return { args, warnings }
}
