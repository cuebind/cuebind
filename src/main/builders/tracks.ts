import type { TracksPlan } from '@shared/tracks'
import { readFlags } from '@shared/inputFormats'

/**
 * ffmpeg args (no global flags / ffmpeg path) that copy the planned streams into a new file. Stream indices come from the
 * probe data (never from metadata-map expressions). Nothing is re-encoded; only text subtitles may be converted so the
 * container can store them.
 */
export function buildTracksArgs(input: string, plan: TracksPlan, outputPath: string): string[] {
  const args: string[] = [...readFlags(input), '-i', input, '-map_chapters', '0']
  for (const i of plan.video) args.push('-map', `0:${i}`)
  for (const t of plan.audio) args.push('-map', `0:${t.index}`)
  for (const t of plan.subs) args.push('-map', `0:${t.index}`)
  if (plan.container === 'mkv') args.push('-map', '0:t?') // fonts and other attachments (styled subtitles need them)
  args.push('-c', 'copy')
  plan.audio.forEach((t, k) => { if (t.makeDefault !== null) args.push(`-disposition:a:${k}`, t.makeDefault ? 'default' : '0') })
  plan.subs.forEach((t, k) => {
    if (t.makeDefault !== null) args.push(`-disposition:s:${k}`, t.makeDefault ? 'default' : '0')
    // mov_text cannot live in MKV; MP4 only stores mov_text; WebM only WebVTT (copied as is).
    if (plan.container === 'mkv' && t.codec === 'mov_text') args.push(`-c:s:${k}`, 'srt')
    if (plan.container === 'mp4' && t.codec !== 'mov_text') args.push(`-c:s:${k}`, 'mov_text')
  })
  if (plan.container === 'mp4') args.push('-movflags', '+faststart')
  args.push(outputPath)
  return args
}
