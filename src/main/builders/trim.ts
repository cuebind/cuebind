import { isProgramStreamPath } from '@shared/inputFormats'
import { canonicalLanguage, planTracks } from '@shared/tracks'
import type { MediaInfo } from '@shared/types'
import { buildTracksArgs } from './tracks'

export interface TrimInput { startSec: number; newDurationSec: number; mode: 'fast' | 'exact' }
export interface TrimBuild { args: string[]; warnings: string[]; ext: string; vcodec: string }

/** Exact mode keeps the codec family: H.264 -> CRF 18, HEVC -> CRF 20, anything else -> H.264 CRF 18. */
export function exactVideoArgs(codec: string | undefined): { args: string[]; vcodec: string } {
  if (codec === 'hevc') return { args: ['-c:v', 'libx265', '-crf', '20', '-tag:v', 'hvc1', '-x265-params', 'log-level=error'], vcodec: 'hevc' }
  if (codec === 'h264') return { args: ['-c:v', 'libx264', '-crf', '18'], vcodec: 'h264' }
  return { args: ['-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p'], vcodec: 'h264' }
}

const secs = (n: number) => n.toFixed(3)
/** How far before the exact start the quick seek lands in exact mode; the rest is decoded and thrown away. */
const PRE_ROLL_SEC = 5

/**
 * ffmpeg args (no global flags / ffmpeg path) to cut one file. Streams are chosen by explicit index (same rules as the
 * track tool: everything is kept, anything the container cannot hold is left out with a warning).
 * fast  : seek BEFORE the input, limit the duration, copy streams, shift timestamps to start at 0. The picture can only
 *          start at a keyframe, so the result may begin up to about one keyframe interval early (a bit more with B-frames).
 * exact : seek in two steps and re-encode the video so the cut lands on the frame; audio is copied.
 */
export function buildTrimArgs(input: string, info: MediaInfo, outputPath: string, t: TrimInput): TrimBuild {
  const streams = info.streams ?? []
  const langs = (type: 'audio' | 'subtitle') => [...new Set(streams.filter((s) => s.type === type).map((s) => canonicalLanguage(s.language)))]
  // Keep every audio and subtitle track (whatever its language) that the container can hold; flags stay as they are.
  const plan = planTracks(info, { keepAudio: langs('audio'), keepSubs: langs('subtitle'), preferredAudio: null, preferredSub: null })
  const warnings = [...plan.warnings]
  for (const t of [...plan.audio, ...plan.subs]) t.makeDefault = null

  // Start from the copy command of the track tool, then insert the seek/limit options and (exact) the video encoder.
  const base = buildTracksArgs(input, plan, outputPath)
  const out = base.slice(0, -1) // without the output path
  const iIdx = out.indexOf('-i')
  const copyIdx = out.indexOf('-c')
  let vcodec = info.video?.codec ?? ''
  const codecArgs: string[] = ['-c', 'copy']
  let seekBefore: string[], seekAfter: string[] = []
  if (t.mode === 'exact') {
    const e = exactVideoArgs(info.video?.codec)
    codecArgs.push(...e.args); vcodec = e.vcodec
    // Two-step seek: jump near the start quickly (before the input), then decode up to the exact frame (after the input).
    // A single seek before the input drifts audio and video apart when the audio is copied and the video is re-encoded.
    const coarse = Math.max(0, t.startSec - PRE_ROLL_SEC)
    seekBefore = ['-ss', secs(coarse)]
    seekAfter = ['-ss', secs(t.startSec - coarse)]
  } else {
    seekBefore = ['-ss', secs(t.startSec)] // keyframe cut: the picture starts at a keyframe at or shortly before this point
  }
  // MPEG program streams (.mpg, .mpeg, .vob): a seek in front of the input lands mid-audio-frame and leaves a damaged first audio
  // packet, so read from the start and let the output-side seek discard everything before the cut. Slower on big files, but clean.
  if (isProgramStreamPath(input)) { seekBefore = []; seekAfter = ['-ss', secs(t.startSec)] }
  const merged = [...out.slice(0, iIdx), ...seekBefore, ...out.slice(iIdx, iIdx + 2), ...seekAfter, '-t', secs(t.newDurationSec),
    ...out.slice(iIdx + 2, copyIdx), ...codecArgs, ...out.slice(copyIdx + 2), '-avoid_negative_ts', 'make_zero', outputPath]
  let ext = plan.ext
  // WebM cannot hold H.264/H.265, so an exact cut of a WebM file is saved as MKV.
  if (t.mode === 'exact' && plan.container === 'webm' && vcodec !== info.video?.codec) { ext = '.mkv'; warnings.push(`This file is WebM; it was saved as MKV because the video had to be re-encoded.`) }
  return { args: merged, warnings, ext, vcodec }
}
