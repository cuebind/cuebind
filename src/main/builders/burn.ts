import { basename } from 'node:path'
import { readFlags } from '@shared/inputFormats'
import { audioOk, TEXT_SUBS } from '@shared/compat'
import type { MergeBuild } from './merge'

export interface BurnInput {
  video: string
  /** The one subtitle file to draw onto the picture. */
  subtitle: string
  outputPath: string
  format: 'mkv' | 'mp4'
  /** Subtitle streams already inside the video (stream index within the input file + codec). */
  existingSubs: { index: number; codec: string }[]
  /** Codec names of the video's audio streams, in order. */
  existingAudio: string[]
}

/** Quality of the re-encode. Visually very close to the source, at the cost of a bigger file than the original if that was H.265. */
export const BURN_CRF = 20

/**
 * The `subtitles` video filter for a file path. Filter strings are parsed twice by ffmpeg (once for the filter graph,
 * once for the option value), so special characters need escaping at both levels. Windows drive colons (C:) are the
 * classic trap. Passing args as an array avoids the shell, but not this ffmpeg-level syntax.
 */
export function subtitlesFilter(subtitlePath: string): string {
  const p = subtitlePath.replace(/\\/g, '/') // ffmpeg accepts forward slashes on Windows, and it avoids a third level of escaping
  const optionValue = p.replace(/[\\':]/g, '\\$&') // level 2: option parser splits on ':' and honours \ and '
  return `subtitles=filename=${optionValue.replace(/[\\',;[\]]/g, '\\$&')}` // level 1: filter graph splits on , ; [ ]
}

/**
 * Builds ffmpeg args (without global flags / ffmpeg path) that draw one subtitle file onto the video ("hard subs").
 * The video is re-encoded to H.264; audio is stream-copied (converted only if the container cannot hold it).
 * Subtitle tracks already in the video are kept where the container allows.
 */
export function buildBurnArgs(input: BurnInput): MergeBuild {
  const { video, outputPath, format } = input
  const name = basename(video)
  const warnings: string[] = []
  const args: string[] = [...readFlags(video), '-i', video, '-map', '0:V:0', '-map', '0:a?']

  // Existing soft subtitle tracks (the burned one is not a track, it is part of the picture).
  const kept = format === 'mkv' ? input.existingSubs : input.existingSubs.filter((s) => TEXT_SUBS.has(s.codec))
  const dropped = input.existingSubs.length - kept.length
  if (dropped > 0) warnings.push(`${name}: ${dropped} picture-based subtitle track(s) cannot be stored in MP4 and were left out.`)
  for (const s of kept) args.push('-map', `0:${s.index}`)

  args.push('-vf', subtitlesFilter(input.subtitle),
    '-c:v', 'libx264', '-crf', String(BURN_CRF), '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'copy')
  if (format === 'mp4') {
    input.existingAudio.forEach((codec, k) => {
      if (!audioOk('mp4', codec)) {
        args.push(`-c:a:${k}`, 'aac', `-b:a:${k}`, '192k')
        warnings.push(`${name}: audio track ${k + 1} (${codec}) is not MP4-compatible and was converted to AAC.`)
      }
    })
  }
  if (kept.length) {
    if (format === 'mkv') {
      args.push('-c:s', 'copy')
      kept.forEach((s, k) => { if (s.codec === 'mov_text') args.push(`-c:s:${k}`, 'srt') }) // mov_text cannot live in MKV
    } else args.push('-c:s', 'mov_text')
  }
  if (format === 'mp4') args.push('-movflags', '+faststart')
  args.push(outputPath)
  return { args, warnings }
}
