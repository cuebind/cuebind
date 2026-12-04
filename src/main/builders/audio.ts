import { readFlags } from '@shared/inputFormats'
import { AUDIO_TARGETS, type AudioTargetId } from '@shared/formats'
import type { AudioExtractPlan } from '@shared/audioExtract'

/**
 * ffmpeg args (no global flags / ffmpeg path) that write the planned audio track as its own file. Only the chosen audio stream is
 * mapped, by the stream index from the probe data (never by a language expression). The picture, subtitles and data tracks are dropped,
 * chapters are left out, and the title/artist style tags are kept. The container is always named with -f, so the extension never decides.
 */
export function buildAudioArgs(input: string, plan: AudioExtractPlan, target: AudioTargetId, outputPath: string): string[] {
  if (plan.skip || plan.streamIndex === null || plan.action === null) throw new Error('This file has no audio to extract.')
  const t = AUDIO_TARGETS[target]
  const args: string[] = [...readFlags(input), '-i', input, '-vn', '-sn', '-dn', '-map', `0:${plan.streamIndex}`, '-map_metadata', '0', '-map_chapters', '-1']
  if (plan.action === 'copy') {
    args.push('-c:a', 'copy')
  } else {
    args.push('-c:a', plan.encoder ?? t.encoder)
    if (plan.kbps !== null) args.push('-b:a', `${plan.kbps}k`)
    if (plan.channels !== null) args.push('-ac', String(plan.channels))
    if (plan.layout) args.push('-af', `aformat=channel_layouts=${plan.layout}`) // e.g. AC-3's 5.1(side) -> 5.1, the only 5.1 Opus accepts
  }
  if (t.extension === '.m4a') args.push('-movflags', '+faststart')
  args.push('-f', t.muxer, outputPath)
  return args
}
