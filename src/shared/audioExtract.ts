// Edit > Audio: what to do with ONE file when its sound is pulled out as a separate file. Pure, no file access. The Audio page
// (for the row text), the job service (for the real args) and the tests all call planAudioExtract, so the list and the job agree.
import { AUDIO_ENCODERS, AUDIO_TARGETS, audioCodecLabel, type AudioTargetId } from './formats'
import { canonicalLanguage, languageLabel, type LangCount } from './tracks'
import type { MediaInfo } from './types'

export interface AudioExtractOptions {
  target: AudioTargetId
  /** kbit/s for the lossy targets. A value the target does not offer becomes its default. Ignored for FLAC. */
  kbps: number | null
  /** Canonical language code of the track to use, or null = the file's default track. */
  track: string | null
  /** Convert even when the track is already in the target's codec (needed to get a different bit rate). Has no effect on FLAC. */
  reencode: boolean
}

export interface AudioExtractPlan {
  /** Plain reason to leave this file alone, or null when there is something to do. */
  skip: string | null
  /** Stream index in the file (what the builder maps). null when skipped. */
  streamIndex: number | null
  /** Language of the chosen track (canonical code). */
  language: string | null
  action: 'copy' | 'encode' | null
  /** Output extension with the dot. */
  ext: string
  /** Encoder name when converting, never shown. */
  encoder: string | null
  /** Bit rate when converting to a lossy format, else null. */
  kbps: number | null
  /** Mix down to this many channels, null = keep. */
  channels: number | null
  /** Convert to this channel layout first (Opus accepts only some), null = leave as is. */
  layout: string | null
  sourceCodec: string | null
  sourceChannels: number | null
  /** The plan in plain words, e.g. "Copies the audio, no quality loss". */
  summary: string
  /** Which track was used when the file has more than one, e.g. "Uses audio track 2 of 3 (English)". null with a single track. */
  trackText: string | null
  warnings: string[]
  /** Good to know, but not a problem (a conversion costs a little quality). */
  notes: string[]
}

export const NO_AUDIO_MESSAGE = 'No audio in this file'

/** Codecs that keep every bit of the sound. Anything else is lossy (DTS is treated as lossy: the probe cannot tell DTS-HD apart). */
export function isLosslessAudio(codec: string): boolean {
  return codec.startsWith('pcm_') || ['flac', 'alac', 'truehd', 'mlp', 'wavpack', 'ape', 'tta'].includes(codec)
}

export interface AudioTrack { index: number; position: number; codec: string; language: string; channels: number | null; isDefault: boolean }

/** The file's audio tracks in file order, with the stream index the builder needs. Empty when the file was not probed in detail. */
export function audioTracksOf(info: MediaInfo): AudioTrack[] {
  return (info.streams ?? []).filter((s) => s.type === 'audio').map((s, position) => ({
    index: s.index, position, codec: s.codec, language: canonicalLanguage(s.language), channels: info.audio[position]?.channels ?? null, isDefault: s.isDefault
  }))
}

/** The bit rate to use: the chosen one if the target offers it, else the target's own default. null for lossless targets. */
export function kbpsFor(target: AudioTargetId, kbps: number | null): number | null {
  const t = AUDIO_TARGETS[target]
  if (t.lossless) return null
  return kbps !== null && t.kbpsChoices.includes(kbps) ? kbps : t.defaultKbps
}

/** A language choice only counts while at least one listed file has that language; otherwise it is treated as "Default track". */
export function effectiveTrackChoice(choice: string | null, languages: readonly LangCount[]): string | null {
  return choice !== null && languages.some((l) => l.code === choice) ? choice : null
}

const channelText = (n: number): string => (n === 1 ? 'mono' : n === 2 ? 'stereo' : `${n} channels`)

export function planAudioExtract(info: MediaInfo, o: AudioExtractOptions): AudioExtractPlan {
  const target = AUDIO_TARGETS[o.target]
  const base: AudioExtractPlan = {
    skip: null, streamIndex: null, language: null, action: null, ext: target.extension, encoder: null, kbps: null, channels: null, layout: null,
    sourceCodec: null, sourceChannels: null, summary: '', trackText: null, warnings: [], notes: []
  }
  const tracks = audioTracksOf(info)
  if (tracks.length === 0) {
    // A file probed without stream details but with audio would be misread as silent, so say what is really going on.
    const skip = info.audio.length > 0 ? 'Cuebind could not read this file\'s audio tracks' : NO_AUDIO_MESSAGE
    return { ...base, skip, summary: skip }
  }

  // ----- which track -----
  const warnings: string[] = []
  const defaultTrack = tracks.find((t) => t.isDefault) ?? tracks[0]!
  let chosen = defaultTrack
  if (o.track !== null) {
    const match = tracks.find((t) => t.language === o.track)
    if (match) chosen = match
    else warnings.push(`There is no ${languageLabel(o.track)} audio in this file, so its default track (${languageLabel(defaultTrack.language)}) was used.`)
  }
  const trackText = tracks.length > 1 ? `Uses audio track ${chosen.position + 1} of ${tracks.length} (${languageLabel(chosen.language)})` : null

  // ----- copy or convert -----
  const sameCodec = chosen.codec === target.codec
  // "Convert anyway" means nothing for FLAC (no bit rate to change), so a FLAC track in FLAC is always copied.
  const copy = sameCodec && (!o.reencode || target.lossless)
  const notes: string[] = []
  const common = { ...base, streamIndex: chosen.index, language: chosen.language, sourceCodec: chosen.codec, sourceChannels: chosen.channels, trackText, warnings }

  if (copy) {
    return { ...common, action: 'copy', summary: 'Copies the audio, no quality loss', notes }
  }

  const enc = AUDIO_ENCODERS[target.encoder]!
  let channels: number | null = null
  let layout: string | null = null
  const n = chosen.channels
  if (n !== null && n > enc.maxChannels) {
    channels = enc.maxChannels
    warnings.push(`The audio has ${channelText(n)}, but ${target.label} holds at most ${channelText(enc.maxChannels)}, so it was mixed down to ${channelText(enc.maxChannels)}.`)
  } else if (n !== null && n > 2 && enc.layouts) {
    // Opus only writes a few exact layouts: 5.1 and 7.1 are converted to the one it knows, anything unusual is mixed down.
    layout = enc.layouts[n] ?? null
    if (!layout) {
      channels = 2
      warnings.push(`The audio has ${channelText(n)}, which ${target.label} cannot hold in this form, so it was mixed down to stereo.`)
    }
  }

  const kbps = kbpsFor(o.target, o.kbps)
  const srcLabel = audioCodecLabel(chosen.codec)
  if (!isLosslessAudio(chosen.codec)) {
    if (target.lossless) notes.push(`FLAC keeps the audio exactly as it is in the video, so it will not sound better than the original, and the file will be much bigger.`)
    else notes.push(sameCodec ? `Converting ${srcLabel} again costs a little quality.` : `Converting from ${srcLabel} to ${target.label} costs a little quality.`)
  }
  return {
    ...common, action: 'encode', encoder: target.encoder, kbps, channels, layout, notes,
    summary: kbps === null ? `Converts to ${target.label}, no quality loss` : `Converts to ${target.label} at ${kbps} kbps`
  }
}

/** One line for above Start: how many files will be copied, converted and skipped. */
export function summarizeAudioPlans(plans: readonly AudioExtractPlan[]): string {
  const run = plans.filter((p) => !p.skip)
  if (plans.length === 0) return 'No files added yet'
  const copied = run.filter((p) => p.action === 'copy').length, converted = run.length - copied
  const skipped = plans.length - run.length
  const parts = [
    ...(copied > 0 ? [`${copied} copied`] : []),
    ...(converted > 0 ? [`${converted} converted`] : []),
    ...(skipped > 0 ? [`${skipped} skipped`] : [])
  ]
  return `${run.length} of ${plans.length} ${plans.length === 1 ? 'file' : 'files'} will give an audio file${parts.length ? ` (${parts.join(', ')})` : ''}`
}
