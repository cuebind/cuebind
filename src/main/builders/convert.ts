import { basename } from 'node:path'
import { readFlags } from '@shared/inputFormats'
import { AUDIO_KBPS, VIDEO_KBPS, clampKbps } from '@shared/bitrate'
import { FORMATS, VIDEO_ENCODERS, qscaleFromCrf, theoraQFromCrf, type BuildCapabilities, type FormatId } from '@shared/formats'
import { planConversion, type ConversionPlan, type VideoPlan } from '@shared/planner'
import type { SampleWindow } from '@shared/preview'
import { UNKNOWN_DURATION_MESSAGE, planTargetSize, tooSmallMessage } from '@shared/targetSize'
import type { ConvertOptions, MediaInfo, X265Speed } from '@shared/types'

export interface ConvertBuild {
  args: string[]
  /** Plain-language notes for this file (what was converted, what was left out). */
  warnings: string[]
  /** copy = the video is not re-encoded. */
  mode: 'copy' | 'encode'
  container: FormatId
  suffix: string
  /** The decisions the arguments were built from (the same plan the file list shows). */
  plan: ConversionPlan
  /** The video bitrate (kbit/s) this file is encoded at, for Target bitrate and Target file size. null when the video is copied or encoded by quality. */
  videoKbps: number | null
}

/** The file cannot be converted to this format. The message is plain language and safe to show as is. */
export class ConvertPlanError extends Error {}

/** Round both sides down to even numbers (4:2:0 video cannot have odd sizes). */
const EVEN_SCALE = 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
/**
 * Limit the SHORTER side to `h` pixels, never enlarge. The other side follows the picture's shape (-2 keeps it even). Landscape: the height
 * is limited; portrait or square: the width is. The commas inside the expressions are protected by the single quotes (filter-graph quoting),
 * so they do not split the filter chain. Replaces EVEN_SCALE when active, because -2 already gives even sizes.
 */
export const resizeScale = (h: number): string => `scale=w='if(gt(iw,ih),-2,min(iw,${h}))':h='if(gt(iw,ih),min(ih,${h}),-2)'`
/** One output frame per input frame: de-interlacing must never double the frame rate. */
const DEINTERLACE = 'yadif=mode=send_frame'

// VP9 has no "preset" names: the encoder's own speed knobs are set from the same speed choice the person already has.
const VP9_SPEED: Record<X265Speed, string[]> = {
  ultrafast: ['-deadline', 'realtime', '-cpu-used', '8'], superfast: ['-deadline', 'realtime', '-cpu-used', '6'],
  veryfast: ['-deadline', 'good', '-cpu-used', '5'], faster: ['-deadline', 'good', '-cpu-used', '4'], fast: ['-deadline', 'good', '-cpu-used', '3'],
  medium: ['-deadline', 'good', '-cpu-used', '2'], slow: ['-deadline', 'good', '-cpu-used', '1']
}

/** Rate control for one encoder family. CRF mode keeps its meaning everywhere: lower = better quality. See qscaleFromCrf / theoraQFromCrf. */
function rateArgs(encoder: string, o: ConvertOptions, videoKbps: number): string[] {
  if (o.rateMode === 'bitrate' || o.rateMode === 'size') return ['-b:v', `${videoKbps}k`] // an average bitrate means the same for every encoder
  switch (VIDEO_ENCODERS[encoder]!.quality) {
    case 'crf': return ['-crf', String(o.crf)]
    case 'vp9-crf': return ['-crf', String(o.crf), '-b:v', '0'] // constant quality needs the bitrate cap switched off
    case 'qscale': return ['-q:v', String(qscaleFromCrf(o.crf))]
    case 'theora-q': return ['-q:v', String(theoraQFromCrf(o.crf))]
  }
}

/** Filters, in the order that makes sense: clean the picture, fix the frame rate, then fix the size. */
function videoFilters(v: VideoPlan): string[] {
  const f: string[] = []
  if (v.deinterlace) f.push(DEINTERLACE)
  if (v.frameRate) f.push(`fps=${v.frameRate.num}/${v.frameRate.den}`)
  if (v.resizeTo) f.push(resizeScale(v.resizeTo))
  else if (v.scaleEven) f.push(EVEN_SCALE)
  return f
}

function videoArgs(v: VideoPlan, o: ConvertOptions, videoKbps: number): string[] {
  if (v.action === 'copy') return ['-c:v', 'copy', ...(v.tag ? ['-tag:v', v.tag] : []), ...(v.bsf ? ['-bsf:v', v.bsf] : [])]
  const enc = v.encoder!
  const args = ['-c:v', enc, ...rateArgs(enc, o, videoKbps)]
  // hvc1 (Apple-compatible H.265) in every container that uses it, as before; the plan leaves it out for TS.
  if (enc === 'libx265') args.push('-preset', o.speed, ...(v.tag ? ['-tag:v', v.tag] : []), '-x265-params', 'log-level=error')
  else {
    if (enc === 'libx264') args.push('-preset', o.speed)
    else if (enc === 'libvpx-vp9') args.push(...VP9_SPEED[o.speed], '-row-mt', '1')
    if (v.profile) args.push('-profile:v', v.profile)
    if (v.tag) args.push('-tag:v', v.tag)
    if (v.pixFmt) args.push('-pix_fmt', v.pixFmt)
  }
  const filters = videoFilters(v)
  if (filters.length) args.push('-vf', filters.join(','))
  return args
}

/**
 * Builds ffmpeg args (no global flags / ffmpeg path) for one file. The decisions come from planConversion (shared with the file
 * list in the UI); this function only turns them into arguments. Streams are mapped explicitly so that containers that cannot
 * hold a stream (cover art, bitmap subtitles, odd audio) never make the job fail.
 * Throws ConvertPlanError when the file cannot be converted to the chosen format. `build` (optional) lists what this installation
 * can encode, so an unavailable format gives a plain error instead of a failed job.
 */
export function buildConvertArgs(input: string, info: MediaInfo, outputPath: string, o: ConvertOptions, sample?: SampleWindow, build?: BuildCapabilities): ConvertBuild {
  const name = basename(input)
  const plan = planConversion(info, o.container, { preset: o.preset, audio: o.audio, keepSubs: o.keepSubs, maxHeight: o.maxHeight ?? null, ...(build ? { build } : {}) })
  if (plan.error || !plan.video) throw new ConvertPlanError(plan.error ?? 'This file cannot be converted.')
  const container = plan.target
  const fmt = FORMATS[container]
  const warnings = plan.warnings.map((w) => `${name}: ${w}`)

  // Test-encode preview: seek BEFORE the input (fast and frame-accurate when re-encoding) and stop after the sample length.
  // Everything else is identical to a real job, so the preview uses exactly the same settings.
  const args: string[] = sample ? [...readFlags(input), '-ss', sample.startSec.toFixed(3), '-i', input, '-t', sample.durationSec.toFixed(3)] : [...readFlags(input), '-i', input]
  // Quality control for any video we re-encode: constant quality (CRF), an average bitrate, or a file size. Clamped so odd input never reaches ffmpeg.
  let videoKbps = clampKbps(o.videoKbps, VIDEO_KBPS)
  const audioKbps = clampKbps(o.audioKbps, AUDIO_KBPS)
  // Target file size: this file's own bitrate, worked out here from its length and audio (the Preview and the file list use the same sum).
  // It always uses the FULL length, also for the Preview's short sample, so the sample is encoded the way the real file will be.
  if (o.rateMode === 'size' && plan.video.action === 'encode') {
    const size = planTargetSize(info, plan, o)
    if (size.kind === 'unknown-duration') throw new ConvertPlanError(UNKNOWN_DURATION_MESSAGE)
    if (size.kind === 'too-small') warnings.push(`${name}: ${tooSmallMessage(o.targetMB, size.estimatedBytes)}`) // still encoded, at the minimum
    if (size.kind === 'ok' || size.kind === 'too-small') videoKbps = size.videoKbps
  }

  // --- stream selection ---
  args.push('-map', '0:V?') // capital V: real video only, never cover art
  // All audio tracks normally; numbered ones when the format holds just one.
  if (plan.audio.length === info.audio.length) args.push('-map', '0:a?')
  else for (const a of plan.audio) args.push('-map', `0:a:${a.index}`)
  const keptSubs = plan.subtitles.filter((s) => s.action !== 'drop')
  for (const s of keptSubs) args.push('-map', `0:${s.index}`)
  if (plan.keepAttachments) args.push('-map', '0:t?') // fonts used by styled subtitles
  if (!plan.keepChapters && (info.detail?.chapters ?? 0) > 0) args.push('-map_chapters', '-1')

  // --- video ---
  args.push(...videoArgs(plan.video, o, videoKbps))
  const suffix = o.preset === 'smaller' ? '_h265' : '_converted'
  // A note even though nothing is lost: the video had to be re-encoded, and why.
  if (o.preset === 'same' && plan.video.action === 'encode') warnings.unshift(`${name}: ${plan.video.reason}.`)

  // --- audio ---
  // "Convert everything" sets one codec for all tracks; otherwise copy and override only the tracks that must change.
  const convertAll = o.audio === 'aac'
  const first = plan.audio[0]
  if (convertAll && first?.encoder) {
    args.push('-c:a', first.encoder, ...(first.encoder.startsWith('pcm_') ? [] : ['-b:a', `${audioKbps}k`]))
    plan.audio.forEach((a, k) => {
      if (a.channels) args.push(`-ac:a:${k}`, String(a.channels))
      if (a.layout) args.push(`-filter:a:${k}`, `aformat=channel_layouts=${a.layout}`)
    })
  } else {
    args.push('-c:a', 'copy')
    plan.audio.forEach((a, k) => {
      if (a.action !== 'encode') return
      args.push(`-c:a:${k}`, a.encoder!)
      if (!a.encoder!.startsWith('pcm_')) args.push(`-b:a:${k}`, `${audioKbps}k`)
      if (a.channels) args.push(`-ac:a:${k}`, String(a.channels))
      if (a.layout) args.push(`-filter:a:${k}`, `aformat=channel_layouts=${a.layout}`) // e.g. AC-3's 5.1(side) -> 5.1 for Opus
      warnings.push(`${name}: audio track ${k + 1}: ${a.reason}.`)
    })
  }

  // --- subtitle codecs ---
  if (keptSubs.length) {
    const policy = fmt.subtitles
    if (policy.kind === 'copy') {
      args.push('-c:s', 'copy')
      keptSubs.forEach((s, k) => { if (s.action === 'convert' && s.codec) args.push(`-c:s:${k}`, s.codec) }) // mov_text cannot live in MKV: SRT is the same text
    } else if (policy.kind === 'text-as') args.push('-c:s', policy.codec)
  }
  if (fmt.faststart) args.push('-movflags', '+faststart')
  // The three original formats are picked by the file extension, exactly as before. Every other format names its muxer so the extension never decides.
  if (container !== 'mp4' && container !== 'mkv' && container !== 'webm') args.push('-f', fmt.muxer)
  args.push(outputPath)
  return { args, warnings, mode: plan.video.action, container, suffix, plan, videoKbps: plan.video.action === 'encode' && o.rateMode !== 'crf' ? videoKbps : null }
}
