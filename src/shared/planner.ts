// The conversion planner: decides, per stream, "copy it" or "re-encode it" for one file and one target format.
// Pure. buildConvertArgs turns the plan into command arguments, the UI turns it into plain words (describePlan),
// so the decision exists in exactly one place.
import {
  AUDIO_ENCODERS, FORMATS, TEXT_SUBTITLE_CODECS, VIDEO_ENCODERS, audioCodecLabel, formatHoldsAudio, formatHoldsVideo,
  formatOfPath, nearestMpegRate, rateLabel, videoCodecLabel, type BuildCapabilities, type FormatId
} from './formats'
import type { MaxHeight, MediaInfo } from './types'

export type PlanPreset = 'smaller' | 'same'
export interface PlanOptions {
  preset: PlanPreset
  /** auto/copy: copy audio the target can hold, convert the rest. aac: convert all audio to the target's usual codec. */
  audio: 'auto' | 'copy' | 'aac'
  keepSubs: boolean
  /** Resolution limit (short side). Undefined or null = keep the original size. */
  maxHeight?: MaxHeight
  /** When given, formats whose encoders are missing from this build produce a plain-language error instead of a plan. */
  build?: BuildCapabilities
}

export interface VideoPlan {
  action: 'copy' | 'encode'
  /** Codec of the output video (ffprobe naming). */
  codec: string
  /** Encoder to use, null when copying. */
  encoder: string | null
  reason: string
  /** Round width/height down to even numbers (only when the source size is odd or unknown). */
  scaleEven: boolean
  /** Shrink so the shorter side is this many pixels (never enlarges). null = no resize. Replaces scaleEven when set. */
  resizeTo: number | null
  /** Output pixel format, null = leave to the encoder. */
  pixFmt: 'yuv420p' | null
  /** One frame per frame de-interlace (never doubles the frame rate). */
  deinterlace: boolean
  /** Forced output frame rate (MPEG targets only). */
  frameRate: { num: number; den: number } | null
  tag: string | null
  profile: 'baseline' | 'high' | null
  /** Stream rewrite for a copied video stream (see FormatSpec.copyBsf), null = none. */
  bsf: string | null
}
export interface AudioPlan {
  /** Position among the source's audio streams (0 = first audio track). */
  index: number
  action: 'copy' | 'encode'
  sourceCodec: string
  codec: string
  encoder: string | null
  /** Down-mix to this many channels, null = keep the layout. */
  channels: number | null
  /** Convert to this channel layout first (encoders that accept only some layouts), null = leave as is. */
  layout: string | null
  reason: string
}
export interface SubtitlePlan {
  /** Stream index in the source file. */
  index: number
  action: 'copy' | 'convert' | 'drop'
  sourceCodec: string
  /** Output codec (null when dropped). */
  codec: string | null
  reason: string
}
export interface ConversionPlan {
  target: FormatId
  video: VideoPlan | null
  /** Only the audio tracks that are kept. */
  audio: AudioPlan[]
  subtitles: SubtitlePlan[]
  /** Plain-language list of what is left out (also counted in warnings when it matters). */
  dropped: string[]
  warnings: string[]
  /** fast = every kept video and audio stream is copied (subtitle conversion is instant and does not count). */
  speed: 'fast' | 'slow'
  /** Set when there is nothing to do for this file with the "same quality" goal. */
  fileLevelSkip: string | null
  keepChapters: boolean
  keepAttachments: boolean
  /** Set when this file cannot be converted to this target. No other field is meaningful then. */
  error: string | null
}

/** The Resolution choices, largest first. */
export const MAX_HEIGHT_CHOICES: readonly (1080 | 720 | 480)[] = [1080, 720, 480]

/** The shorter side of the picture, or null when the size is unknown. */
export const shortSide = (v: { width: number | null; height: number | null } | null | undefined): number | null =>
  v && v.width && v.height ? Math.min(v.width, v.height) : null

/** Will this cap actually shrink this video? Only when the size is known and the shorter side is bigger than the cap. */
export function needsResize(info: MediaInfo, maxHeight: MaxHeight | undefined): boolean {
  const s = shortSide(info.video)
  return !!maxHeight && s !== null && s > maxHeight
}

/** Size of the picture after the cap. Same maths as the scale filter: the shorter side becomes the cap, the other side keeps the shape and is made even. */
export function resizedSize(width: number, height: number, maxHeight: MaxHeight | undefined): { width: number; height: number } {
  if (!maxHeight || Math.min(width, height) <= maxHeight) return { width, height }
  const even = (n: number) => Math.max(2, 2 * Math.round(n / 2))
  return width > height
    ? { width: even((width * maxHeight) / height), height: maxHeight }
    : { width: maxHeight, height: even((height * maxHeight) / width) }
}

const INTERLACED = new Set(['tt', 'bb', 'tb', 'bt'])
const PICTURE_SUBS = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub', 'dvb_teletext'])
const HDR_TRANSFERS = new Set(['smpte2084', 'arib-std-b67'])
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Encoder used when ALL audio is converted ("convert everything"): AAC, except in formats that cannot hold AAC,
 * which use their own usual codec. One rule, used by the planner and by the page's option labels.
 */
export function convertAllAudioEncoder(target: FormatId): string {
  const fmt = FORMATS[target]
  return fmt.audio && !formatHoldsAudio(target, 'aac') ? fmt.defaultAudioEncoder : 'aac'
}

const failed = (target: FormatId, error: string): ConversionPlan => ({
  target, video: null, audio: [], subtitles: [], dropped: [], warnings: [], speed: 'slow', fileLevelSkip: null,
  keepChapters: false, keepAttachments: false, error
})

export function planConversion(info: MediaInfo, requested: FormatId, o: PlanOptions): ConversionPlan {
  const target: FormatId = requested
  const fmt = FORMATS[target]
  if (!info.video) return failed(target, 'This file has no video, so there is nothing to convert.')
  if (o.preset === 'smaller' && !formatHoldsVideo(target, 'hevc'))
    return failed(target, `${fmt.label} cannot hold H.265 video. Choose MP4, MKV, MOV or TS, or use Same quality.`)

  const warnings: string[] = []
  const dropped: string[] = []
  const detail = info.detail

  // ----- video -----
  const v = info.video
  let encoderName: string
  let reason: string
  let copy = false
  const resize = needsResize(info, o.maxHeight)
  if (o.preset === 'smaller') { encoderName = 'libx265'; reason = 'Re-encodes the video to H.265 to make the file smaller' }
  else if (formatHoldsVideo(target, v.codec) && resize) {
    // The video would fit as it is, but a smaller picture means it has to be re-encoded.
    encoderName = fmt.defaultVideoEncoder
    reason = `Resized to ${o.maxHeight}p`
  } else if (formatHoldsVideo(target, v.codec)) {
    copy = true; encoderName = ''; reason = `${videoCodecLabel(v.codec)} video fits ${fmt.label}, so it is copied without re-encoding`
  } else {
    encoderName = fmt.defaultVideoEncoder
    reason = `${fmt.label} cannot hold ${videoCodecLabel(v.codec)} video, so it is re-encoded to ${videoCodecLabel(VIDEO_ENCODERS[encoderName]!.codec)}`
  }
  const enc = copy ? null : VIDEO_ENCODERS[encoderName]!
  const videoPlan: VideoPlan = {
    action: copy ? 'copy' : 'encode', codec: copy ? v.codec : enc!.codec, encoder: enc?.name ?? null, reason,
    scaleEven: false, resizeTo: null, pixFmt: null, deinterlace: false, frameRate: null, tag: null, profile: null, bsf: null
  }
  if (copy) {
    const w = fmt.copyWarnings?.[v.codec]
    if (w) warnings.push(w)
    // H.265 copied into MP4/MOV needs the Apple tag, otherwise QuickTime and many TVs refuse to open it.
    videoPlan.tag = fmt.tags?.[v.codec] ?? null
    videoPlan.bsf = fmt.copyBsf?.[v.codec] ?? null
  } else {
    const e = enc!
    if (e.name === 'libx264' && fmt.x264Profile) videoPlan.profile = fmt.x264Profile
    if (o.preset === 'smaller') videoPlan.tag = target === 'ts' ? null : 'hvc1'
    else videoPlan.tag = fmt.tags?.[e.codec] ?? null
    // x265 keeps today's behaviour (the encoder picks the pixel format); every other encoder gets 8-bit 4:2:0,
    // the only form all players and all of these encoders agree on.
    if (e.name !== 'libx265') {
      videoPlan.pixFmt = 'yuv420p'
      const deep = (detail?.video?.bitDepth ?? 8) > 8
      if (deep) warnings.push(HDR_TRANSFERS.has(detail?.video?.colorTransfer ?? '')
        ? 'This video uses HDR colours. They are converted to standard 8-bit colours and may look flat or washed out.'
        : 'This video uses 10-bit colours. They are converted to 8-bit and may look slightly different.')
    }
    // Odd or unknown sizes break 4:2:0 encoders. A resize makes both sides even by itself, so it replaces this.
    if (resize) videoPlan.resizeTo = o.maxHeight!
    else videoPlan.scaleEven = !(v.width && v.height) || v.width % 2 === 1 || v.height % 2 === 1
    if (INTERLACED.has(detail?.video?.fieldOrder ?? '')) videoPlan.deinterlace = true
    if (e.mpegRates && v.fps) {
      const r = nearestMpegRate(v.fps)
      if (!r.exact || v.fps > 60) {
        videoPlan.frameRate = { num: r.num, den: r.den }
        warnings.push(`${target === 'mpeg' ? 'MPEG' : fmt.label} only allows standard frame rates, so ${rateLabel({ num: Math.round(v.fps * 1000), den: 1000 })} fps became ${rateLabel(r)} fps.`)
      }
    }
  }

  // ----- audio -----
  const audio: AudioPlan[] = []
  let keepIndex = 0
  if (!fmt.multiAudio && info.audio.length > 1) {
    const flagged = detail?.audio.findIndex((a) => a.isDefault) ?? -1
    keepIndex = flagged >= 0 ? flagged : 0
    const n = info.audio.length - 1
    warnings.push(`${fmt.label} holds one audio track, so only the default one was kept and ${plural(n, 'other was', 'others were')} left out. Choose MKV to keep them all.`)
    dropped.push(`${plural(n, 'audio track', 'audio tracks')} (${fmt.label} holds one)`)
  }
  info.audio.forEach((a, k) => {
    if (!fmt.multiAudio && k !== keepIndex) return
    const fits = formatHoldsAudio(target, a.codec)
    // 'aac' mode converts everything. Targets that cannot hold AAC use their own usual codec instead.
    const forceName = convertAllAudioEncoder(target)
    const convertAll = o.audio === 'aac'
    if (fits && !convertAll) {
      audio.push({ index: k, action: 'copy', sourceCodec: a.codec, codec: a.codec, encoder: null, channels: null, layout: null, reason: `${audioCodecLabel(a.codec)} fits ${fmt.label}, so it is copied` })
      return
    }
    const encSpec = AUDIO_ENCODERS[convertAll ? forceName : fmt.defaultAudioEncoder]!
    let channels: number | null = null
    let layout: string | null = null
    if (a.channels && a.channels > encSpec.maxChannels) {
      channels = encSpec.maxChannels
      warnings.push(`Audio track ${k + 1} has ${a.channels} channels, but ${audioCodecLabel(encSpec.codec)} holds at most ${encSpec.maxChannels}, so it was mixed down to ${encSpec.maxChannels === 2 ? 'stereo' : `${encSpec.maxChannels} channels`}.`)
    } else if (a.channels && a.channels > 2 && encSpec.layouts) {
      // Encoders that only accept certain layouts: convert 5.1/7.1 to the layout they know, down-mix anything unusual.
      layout = encSpec.layouts[a.channels] ?? null
      if (!layout) {
        channels = 2
        warnings.push(`Audio track ${k + 1} has ${a.channels} channels, which ${audioCodecLabel(encSpec.codec)} cannot hold in this form, so it was mixed down to stereo.`)
      }
    }
    audio.push({
      index: k, action: 'encode', sourceCodec: a.codec, codec: encSpec.codec, encoder: encSpec.name, channels, layout,
      reason: fits ? `Converted to ${audioCodecLabel(encSpec.codec)}` : `${fmt.label} cannot hold ${audioCodecLabel(a.codec)}, so it is converted to ${audioCodecLabel(encSpec.codec)}`
    })
  })

  // ----- subtitles -----
  const subtitles: SubtitlePlan[] = []
  const policy = fmt.subtitles
  if (!o.keepSubs) {
    for (const s of info.subtitles) subtitles.push({ index: s.index, action: 'drop', sourceCodec: s.codec, codec: null, reason: 'Subtitles are switched off' })
  } else if (policy.kind === 'none') {
    for (const s of info.subtitles) subtitles.push({ index: s.index, action: 'drop', sourceCodec: s.codec, codec: null, reason: `${fmt.label} cannot hold subtitles` })
    if (info.subtitles.length) warnings.push(`${fmt.label} cannot hold subtitles, so ${plural(info.subtitles.length, 'subtitle track was', 'subtitle tracks were')} left out. Choose MKV to keep them.`)
  } else if (policy.kind === 'copy') {
    // mov_text cannot live in Matroska; SRT is the same text.
    for (const s of info.subtitles) subtitles.push(s.codec === 'mov_text'
      ? { index: s.index, action: 'convert', sourceCodec: s.codec, codec: 'srt', reason: 'Converted to SRT text for MKV' }
      : { index: s.index, action: 'copy', sourceCodec: s.codec, codec: s.codec, reason: 'Copied as is' })
  } else {
    let pictures = 0
    for (const s of info.subtitles) {
      if (!TEXT_SUBTITLE_CODECS.has(s.codec)) {
        pictures++
        subtitles.push({ index: s.index, action: 'drop', sourceCodec: s.codec, codec: null, reason: PICTURE_SUBS.has(s.codec) ? 'Picture-based subtitles cannot be converted' : 'This subtitle type cannot be converted' })
      } else subtitles.push(s.codec === policy.codec
        ? { index: s.index, action: 'copy', sourceCodec: s.codec, codec: s.codec, reason: 'Copied as is' }
        : { index: s.index, action: 'convert', sourceCodec: s.codec, codec: policy.codec, reason: `Converted to ${policy.codec === 'webvtt' ? 'WebVTT' : 'MP4'} text` })
    }
    if (pictures) warnings.push(`${plural(pictures, 'picture-based subtitle track', 'picture-based subtitle tracks')} cannot be converted for ${fmt.label} and ${pictures === 1 ? 'was' : 'were'} left out. Choose MKV to keep ${pictures === 1 ? 'it' : 'them'}.`)
    if (subtitles.some((s) => s.action === 'convert' && s.sourceCodec.match(/^(ass|ssa)$/))) warnings.push('Styled subtitles (colours, fonts, positions) become plain text.')
  }
  const keptSubs = subtitles.filter((s) => s.action !== 'drop')
  const droppedSubs = subtitles.length - keptSubs.length
  if (droppedSubs) dropped.push(plural(droppedSubs, 'subtitle track', 'subtitle tracks'))

  // ----- chapters, fonts, cover art -----
  const keepChapters = fmt.chapters
  if (!fmt.chapters && (detail?.chapters ?? 0) > 0) { warnings.push(`${fmt.label} cannot hold chapters, so they were left out.`); dropped.push('chapters') }
  const keepAttachments = fmt.attachments && keptSubs.length > 0
  if (!keepAttachments && (detail?.attachments ?? 0) > 0) dropped.push('attached files (fonts)')
  if ((detail?.attachedPics ?? 0) > 0) dropped.push('cover picture')

  // ----- build availability -----
  if (o.build) {
    const missing = [videoPlan.encoder, ...audio.map((a) => a.encoder)].filter((n): n is string => !!n && !o.build!.encoders.has(n))
    if (!o.build.muxers.has(fmt.muxer) || missing.length)
      return failed(target, `${fmt.label} is not available: this installation is missing a component it needs.`)
  }

  const speed = videoPlan.action === 'copy' && audio.every((a) => a.action === 'copy') ? 'fast' : 'slow'
  // Nothing to do: "same quality", the file already is this format and everything fits as it is.
  let fileLevelSkip: string | null = null
  if (o.preset === 'same' && speed === 'fast' && formatOfPath(info.path) === target && droppedSubs === 0 && !subtitles.some((s) => s.action === 'convert') && !dropped.length)
    fileLevelSkip = 'Already in this format'

  return { target, video: videoPlan, audio, subtitles, dropped, warnings, speed, fileLevelSkip, keepChapters, keepAttachments, error: null }
}

/** One plain line for the file list: "Fast: no re-encoding" or "Slower: re-encodes video to H.264 and audio to AAC". */
export function describePlan(plan: ConversionPlan): string {
  if (plan.error) return plan.error
  if (plan.speed === 'fast') return 'Fast: no re-encoding'
  const parts: string[] = []
  if (plan.video?.action === 'encode') parts.push(`video to ${videoCodecLabel(plan.video.codec)}`)
  const enc = [...new Set(plan.audio.filter((a) => a.action === 'encode').map((a) => audioCodecLabel(a.codec)))]
  if (enc.length) parts.push(`audio to ${enc.join(' and ')}`)
  const resized = plan.video?.resizeTo ? `, resized to ${plan.video.resizeTo}p` : ''
  return `Slower: re-encodes ${parts.join(' and ')}${resized}`
}

/** "6 files: 4 fast, 2 re-encoded" for the line above the Start button. Failed plans are counted separately. */
export function summarizePlans(plans: ConversionPlan[]): string {
  const ok = plans.filter((p) => !p.error)
  const fast = ok.filter((p) => p.speed === 'fast').length
  const bad = plans.length - ok.length
  const base = `${plural(plans.length, 'file', 'files')}: ${fast} fast, ${ok.length - fast} re-encoded`
  return bad ? `${base}, ${bad} cannot be converted` : base
}
