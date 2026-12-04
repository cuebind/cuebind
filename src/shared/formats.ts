// Output formats described as data. Pure and import-free on purpose: scripts/*.mjs load this very file (see
// scripts/lib/load-formats.mjs), so the app, the build checks and the tests all read ONE table.
//
// Verified against FFmpeg 6.1 / 7.x while writing this (see KNOWN_ISSUES.md for the rest):
//  - WebM refuses SRT/ASS (WebVTT only); AVI, FLV, WMV(ASF), MPEG and OGV refuse every subtitle track.
//  - MPEG-1 video only accepts the 8 standard frame rates; MP2 audio is stereo only, so are MP3 and WMA.
//  - The H.263 encoder only accepts sizes divisible by 4, so H.263 can be copied into 3GP but never created.

export type FormatId = 'mp4' | 'mkv' | 'webm' | 'mov' | 'avi' | 'wmv' | 'flv' | 'mpeg' | 'ts' | 'ogv' | '3gp'
export const FORMAT_IDS: readonly FormatId[] = ['mp4', 'mkv', 'webm', 'mov', 'avi', 'wmv', 'flv', 'mpeg', 'ts', 'ogv', '3gp']

/** How a quality setting (the CRF slider, "lower = better") is expressed to each family of video encoders. */
export type QualityModel =
  | 'crf'        // x264/x265: -crf N
  | 'vp9-crf'    // VP9: -crf N -b:v 0 (constant quality needs the bitrate cap switched off)
  | 'qscale'     // legacy MPEG-4 family: -q:v 2..31 (lower = better), see qscaleFromCrf
  | 'theora-q'   // Theora: -q:v 0..10 (HIGHER = better), see theoraQFromCrf

export interface VideoEncoderSpec {
  /** Encoder name as the processing component knows it. Never shown to the person. */
  name: string
  /** Codec it produces, in ffprobe's naming. */
  codec: string
  quality: QualityModel
  /** The encoder only accepts the standard MPEG frame rates (24, 25, 30, 50, 60 and the 1.001 variants). */
  mpegRates?: boolean
}
export interface AudioEncoderSpec {
  name: string
  codec: string
  /** Most channels the encoder can write. More channels are down-mixed, with a warning. */
  maxChannels: number
  /**
   * Only for encoders that accept just certain channel layouts above stereo: channel count -> layout name. A source with another
   * layout of that size (AC-3 5.1 uses a "side" layout) is first converted to this one; counts not listed are down-mixed to stereo.
   */
  layouts?: Readonly<Record<number, string>>
}

// 4:2:0 odd sizes are fragile in players and refused by x264, x265 and WMV, so every re-encode gets even dimensions.
export const VIDEO_ENCODERS: Readonly<Record<string, VideoEncoderSpec>> = {
  libx264: { name: 'libx264', codec: 'h264', quality: 'crf' },
  libx265: { name: 'libx265', codec: 'hevc', quality: 'crf' },
  'libvpx-vp9': { name: 'libvpx-vp9', codec: 'vp9', quality: 'vp9-crf' },
  mpeg4: { name: 'mpeg4', codec: 'mpeg4', quality: 'qscale' },
  msmpeg4: { name: 'msmpeg4', codec: 'msmpeg4v3', quality: 'qscale' },
  wmv2: { name: 'wmv2', codec: 'wmv2', quality: 'qscale' },
  flv: { name: 'flv', codec: 'flv1', quality: 'qscale' },
  mpeg2video: { name: 'mpeg2video', codec: 'mpeg2video', quality: 'qscale', mpegRates: true },
  mpeg1video: { name: 'mpeg1video', codec: 'mpeg1video', quality: 'qscale', mpegRates: true },
  libtheora: { name: 'libtheora', codec: 'theora', quality: 'theora-q' }
}
export const AUDIO_ENCODERS: Readonly<Record<string, AudioEncoderSpec>> = {
  aac: { name: 'aac', codec: 'aac', maxChannels: 8 },
  libmp3lame: { name: 'libmp3lame', codec: 'mp3', maxChannels: 2 },
  ac3: { name: 'ac3', codec: 'ac3', maxChannels: 6 },
  libopus: { name: 'libopus', codec: 'opus', maxChannels: 8, layouts: { 1: 'mono', 2: 'stereo', 6: '5.1', 8: '7.1' } }, // rejects AC-3's "5.1(side)" and every odd layout
  libvorbis: { name: 'libvorbis', codec: 'vorbis', maxChannels: 8 }, // the built-in Vorbis encoder is stereo-only and experimental
  mp2: { name: 'mp2', codec: 'mp2', maxChannels: 2 },
  wmav2: { name: 'wmav2', codec: 'wmav2', maxChannels: 2 },
  pcm_s16le: { name: 'pcm_s16le', codec: 'pcm_s16le', maxChannels: 8 },
  flac: { name: 'flac', codec: 'flac', maxChannels: 8 } // only used by Edit > Audio (see AUDIO_TARGETS); no video format makes FLAC its default
}

export type SubtitlePolicy =
  | { kind: 'none' }                                   // the container cannot hold subtitles at all
  | { kind: 'copy' }                                   // Matroska: keep everything, mov_text becomes SRT
  | { kind: 'text-as'; codec: 'mov_text' | 'webvtt' }  // text subtitles are converted, picture subtitles dropped

export interface FormatSpec {
  id: FormatId
  label: string
  extension: string // with the dot
  /** Muxer name for -f. Always passed explicitly so the extension never decides. */
  muxer: string
  hint: string
  group: 'common' | 'other'
  /** Video codecs that can be copied in. null = practically anything (Matroska). */
  video: readonly string[] | null
  /** Audio codecs that can be copied in. A trailing * matches a family ("pcm_*"). null = anything. */
  audio: readonly string[] | null
  /** Copy-only extras: the container really holds them, but Cuebind has no encoder to create them. Part of `video`/`audio` already. */
  defaultVideoEncoder: string
  defaultAudioEncoder: string
  subtitles: SubtitlePolicy
  chapters: boolean
  attachments: boolean
  multiAudio: boolean
  /** Extra muxer switches and quirks. */
  faststart?: boolean
  /** Fixed codec tags players rely on, e.g. hvc1 for H.265 in MP4/MOV, XVID for MPEG-4 in AVI. */
  tags?: Readonly<Record<string, string>>
  /** Profile for the default H.264 encode (3GP phones only reliably play baseline). */
  x264Profile?: 'baseline'
  /** Shown when this stream is copied in, because it works but plays badly on many devices. */
  copyWarnings?: Readonly<Record<string, string>>
  /** Stream rewrite needed when a video stream is copied in (video codec -> filter name). AVI wants H.264 in the "start code" layout MP4/MKV do not use. */
  copyBsf?: Readonly<Record<string, string>>
}

export const FORMATS: Readonly<Record<FormatId, FormatSpec>> = {
  mp4: {
    id: 'mp4', label: 'MP4', extension: '.mp4', muxer: 'mp4', group: 'common',
    hint: 'Plays almost everywhere: phones, TVs, browsers.',
    // MPEG-2 and VP9 are kept from the 0.3 behaviour (they mux and decode fine, but many TVs refuse them).
    video: ['h264', 'hevc', 'av1', 'mpeg4', 'mpeg2video', 'vp9'],
    audio: ['aac', 'ac3', 'eac3', 'mp3', 'mp2', 'opus', 'flac', 'alac'],
    defaultVideoEncoder: 'libx264', defaultAudioEncoder: 'aac',
    subtitles: { kind: 'text-as', codec: 'mov_text' }, chapters: true, attachments: false, multiAudio: true,
    faststart: true, tags: { hevc: 'hvc1' },
    copyWarnings: { mpeg2video: 'MPEG-2 video in MP4 will not play on many TVs and phones.', vp9: 'VP9 video in MP4 will not play on some TVs and older devices.' }
  },
  mkv: {
    id: 'mkv', label: 'MKV', extension: '.mkv', muxer: 'matroska', group: 'common',
    hint: 'Holds almost anything: many audio tracks, subtitles, chapters.',
    video: null, audio: null,
    defaultVideoEncoder: 'libx264', defaultAudioEncoder: 'aac',
    subtitles: { kind: 'copy' }, chapters: true, attachments: true, multiAudio: true
  },
  webm: {
    id: 'webm', label: 'WebM', extension: '.webm', muxer: 'webm', group: 'common',
    hint: 'For websites and browsers. Open formats only (VP9, Opus).',
    video: ['vp8', 'vp9', 'av1'], audio: ['opus', 'vorbis'],
    defaultVideoEncoder: 'libvpx-vp9', defaultAudioEncoder: 'libopus',
    subtitles: { kind: 'text-as', codec: 'webvtt' }, chapters: true, attachments: false, multiAudio: true
  },
  mov: {
    id: 'mov', label: 'MOV', extension: '.mov', muxer: 'mov', group: 'other',
    hint: 'Apple QuickTime. Good for editing software and Macs.',
    video: ['h264', 'hevc', 'mpeg4', 'prores'], audio: ['aac', 'ac3', 'pcm_*'],
    defaultVideoEncoder: 'libx264', defaultAudioEncoder: 'aac',
    subtitles: { kind: 'text-as', codec: 'mov_text' }, chapters: true, attachments: false, multiAudio: true,
    faststart: true, tags: { hevc: 'hvc1' }
  },
  avi: {
    id: 'avi', label: 'AVI', extension: '.avi', muxer: 'avi', group: 'other',
    hint: 'Old but very widely supported. No subtitles, no chapters.',
    video: ['mpeg4', 'h264', 'mjpeg'], audio: ['mp3', 'ac3', 'pcm_*'],
    defaultVideoEncoder: 'mpeg4', defaultAudioEncoder: 'libmp3lame',
    subtitles: { kind: 'none' }, chapters: false, attachments: false, multiAudio: true,
    tags: { mpeg4: 'xvid' }, // FFmpeg's own FMP4 tag is refused by many players; XVID is what they expect
    copyBsf: { h264: 'h264_mp4toannexb' }, // without it a copied H.264 stream from MP4/MKV is refused by the AVI writer
    copyWarnings: { h264: 'H.264 in AVI does not play on many older players.' }
  },
  wmv: {
    id: 'wmv', label: 'WMV', extension: '.wmv', muxer: 'asf', group: 'other',
    hint: 'Windows Media. For old Windows software and devices.',
    // vc1, wmv3 and the WMA family can only be copied (nothing here can create them), they are what real WMV files contain.
    video: ['wmv1', 'wmv2', 'msmpeg4v3', 'wmv3', 'vc1'], audio: ['wmav2', 'wmav1', 'wmapro'],
    defaultVideoEncoder: 'wmv2', defaultAudioEncoder: 'wmav2',
    subtitles: { kind: 'none' }, chapters: false, attachments: false, multiAudio: false
  },
  flv: {
    id: 'flv', label: 'FLV', extension: '.flv', muxer: 'flv', group: 'other',
    hint: 'Flash video. Only for old players and web tools.',
    video: ['h264', 'flv1'], audio: ['aac', 'mp3'],
    defaultVideoEncoder: 'libx264', defaultAudioEncoder: 'aac',
    subtitles: { kind: 'none' }, chapters: false, attachments: false, multiAudio: false
  },
  mpeg: {
    id: 'mpeg', label: 'MPEG', extension: '.mpg', muxer: 'mpeg', group: 'other',
    hint: 'DVD-style MPEG-2. For old DVD players and TVs.',
    video: ['mpeg1video', 'mpeg2video'], audio: ['mp2', 'ac3'],
    defaultVideoEncoder: 'mpeg2video', defaultAudioEncoder: 'mp2',
    subtitles: { kind: 'none' }, chapters: false, attachments: false, multiAudio: false
  },
  ts: {
    id: 'ts', label: 'TS', extension: '.ts', muxer: 'mpegts', group: 'other',
    hint: 'Broadcast and camcorder streams. Many players accept it.',
    video: ['h264', 'hevc', 'mpeg2video'], audio: ['aac', 'ac3', 'mp2', 'mp3'],
    defaultVideoEncoder: 'libx264', defaultAudioEncoder: 'aac',
    subtitles: { kind: 'none' }, chapters: false, attachments: false, multiAudio: true
  },
  ogv: {
    id: 'ogv', label: 'OGV', extension: '.ogv', muxer: 'ogv', group: 'other',
    hint: 'Open Ogg video (Theora). Rarely needed.',
    video: ['theora'], audio: ['vorbis', 'opus'],
    defaultVideoEncoder: 'libtheora', defaultAudioEncoder: 'libvorbis',
    subtitles: { kind: 'none' }, chapters: false, attachments: false, multiAudio: false
  },
  '3gp': {
    id: '3gp', label: '3GP', extension: '.3gp', muxer: '3gp', group: 'other',
    hint: 'Small files for very old phones.',
    video: ['h264', 'mpeg4', 'h263'], audio: ['aac'],
    defaultVideoEncoder: 'libx264', defaultAudioEncoder: 'aac',
    subtitles: { kind: 'none' }, chapters: false, attachments: false, multiAudio: false,
    x264Profile: 'baseline'
  }
}

export const isFormatId = (v: unknown): v is FormatId => typeof v === 'string' && (FORMAT_IDS as readonly string[]).includes(v)

// ---------- what a container can hold ----------
const matches = (list: readonly string[] | null, codec: string): boolean =>
  !list || list.some((c) => (c.endsWith('*') ? codec.startsWith(c.slice(0, -1)) : c === codec))
export const formatHoldsVideo = (f: FormatId, codec: string): boolean => matches(FORMATS[f].video, codec)
export const formatHoldsAudio = (f: FormatId, codec: string): boolean => matches(FORMATS[f].audio, codec)

// ---------- subtitles ----------
/** Text-based subtitle codecs (can be converted to another text format). */
export const TEXT_SUBTITLE_CODECS: ReadonlySet<string> = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'subviewer', 'microdvd'])

// ---------- plain-language names (never the engine's) ----------
const VIDEO_NAMES: Record<string, string> = {
  h264: 'H.264', hevc: 'H.265', vp8: 'VP8', vp9: 'VP9', av1: 'AV1', mpeg4: 'MPEG-4', mpeg2video: 'MPEG-2', mpeg1video: 'MPEG-1',
  theora: 'Theora', wmv1: 'WMV 7', wmv2: 'WMV 8', wmv3: 'WMV 9', vc1: 'VC-1', msmpeg4v3: 'MPEG-4 (Microsoft)', flv1: 'Flash video',
  h263: 'H.263', mjpeg: 'Motion JPEG', prores: 'ProRes'
}
const AUDIO_NAMES: Record<string, string> = {
  aac: 'AAC', mp3: 'MP3', mp2: 'MP2', ac3: 'AC-3', eac3: 'E-AC-3', opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC', alac: 'ALAC',
  wmav2: 'WMA', wmav1: 'WMA', wmapro: 'WMA Pro', dts: 'DTS', truehd: 'TrueHD'
}
export const videoCodecLabel = (codec: string): string => VIDEO_NAMES[codec] ?? codec.toUpperCase()
export const audioCodecLabel = (codec: string): string => AUDIO_NAMES[codec] ?? (codec.startsWith('pcm_') ? 'PCM' : codec.toUpperCase())

// ---------- quality mapping ----------
// The CRF slider keeps its meaning ("lower = better quality") for every format. Roughly equal-looking results:
//   x264/x265: CRF as is.            VP9: CRF as is (its scale runs to 63, so the same number is a touch better).
//   qscale encoders (MPEG-4, MPEG-2, WMV, FLV): q = (crf - 12) / 3, clamped 2..31  (crf 18 -> 2, 23 -> 4, 28 -> 5, 35 -> 8).
//   Theora (0..10, higher = better): 10 - (crf - 17) * 0.4, clamped 1..10  (crf 18 -> 10, 23 -> 8, 28 -> 6, 35 -> 3).
export const qscaleFromCrf = (crf: number): number => Math.min(31, Math.max(2, Math.round((crf - 12) / 3)))
export const theoraQFromCrf = (crf: number): number => Math.min(10, Math.max(1, Math.round(10 - (crf - 17) * 0.4)))

// ---------- MPEG frame rates ----------
/** The only rates MPEG-1/2 files may use (as fractions, so 29.97 is exactly 30000/1001). */
export const MPEG_RATES: readonly { num: number; den: number }[] = [
  { num: 24000, den: 1001 }, { num: 24, den: 1 }, { num: 25, den: 1 }, { num: 30000, den: 1001 },
  { num: 30, den: 1 }, { num: 50, den: 1 }, { num: 60000, den: 1001 }, { num: 60, den: 1 }
]
/** Nearest legal MPEG rate to fps (probe values are rounded to 2 decimals, hence the tolerance). */
export function nearestMpegRate(fps: number): { num: number; den: number; exact: boolean } {
  let best = MPEG_RATES[0]!
  for (const r of MPEG_RATES) if (Math.abs(r.num / r.den - fps) < Math.abs(best.num / best.den - fps)) best = r
  return { ...best, exact: Math.abs(best.num / best.den - fps) <= 0.02 }
}
export const rateLabel = (r: { num: number; den: number }): string => String(Math.round((r.num / r.den) * 100) / 100)

// ---------- which container is this file? ----------
const EXT_FORMAT: Record<string, FormatId> = {
  mp4: 'mp4', m4v: 'mp4', mkv: 'mkv', webm: 'webm', mov: 'mov', avi: 'avi', wmv: 'wmv', asf: 'wmv', flv: 'flv',
  mpg: 'mpeg', mpeg: 'mpeg', vob: 'mpeg', ts: 'ts', m2ts: 'ts', mts: 'ts', ogv: 'ogv', '3gp': '3gp', '3g2': '3gp'
}
/** Format a file belongs to by its extension, or null. (ffprobe reports mkv/webm and mp4/mov/3gp identically.) */
export function formatOfPath(path: string): FormatId | null {
  const e = /\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase()
  return (e && EXT_FORMAT[e]) || null
}

// ---------- what this build can really make ----------
/**
 * Names in the processing component's encoder list. Lines look like " V....D libx264  text" (a type letter, then 5 flag
 * characters). Pure, so the app and the tests parse exactly the same way (scripts/check-ffmpeg.mjs has its own copy of this regex).
 */
export function parseEncoderNames(listing: string): Set<string> {
  const names = new Set<string>()
  // Names start with a letter or digit, which skips the legend line "V..... = Video".
  for (const line of listing.split(/\r?\n/)) { const m = /^\s[VAS][A-Z.]{5}\s+([A-Za-z0-9][\w.-]*)/.exec(line); if (m) names.add(m[1]!) }
  return names
}
/** Names in the muxer list. Lines look like "  E mp4  text" or " DE matroska  text"; one line can list several names. */
export function parseMuxerNames(listing: string): Set<string> {
  const names = new Set<string>()
  for (const line of listing.split(/\r?\n/)) { const m = /^\s[D ]E\s+(\S+)/.exec(line); if (m) for (const n of m[1]!.split(',')) names.add(n) }
  return names
}

export interface BuildCapabilities { encoders: ReadonlySet<string>; muxers: ReadonlySet<string> }
export interface FormatAvailability { id: FormatId; ok: boolean; missing: string[]; reason: string | null }

/** Encoders and the muxer a format needs for its default route (subtitle encoders are checked separately by check-ffmpeg). */
export function requiredFor(id: FormatId): { muxer: string; encoders: string[] } {
  const f = FORMATS[id]
  return { muxer: f.muxer, encoders: [f.defaultVideoEncoder, f.defaultAudioEncoder] }
}
export function formatAvailability(id: FormatId, caps: BuildCapabilities): FormatAvailability {
  const need = requiredFor(id)
  const missing = [...(caps.muxers.has(need.muxer) ? [] : [need.muxer]), ...need.encoders.filter((e) => !caps.encoders.has(e))]
  return {
    id, ok: missing.length === 0, missing,
    // Plain reason for the UI: no engine names.
    reason: missing.length === 0 ? null : `${FORMATS[id].label} is not available: this installation is missing a component it needs.`
  }
}

// ---------- audio-only output (Edit > Audio) ----------
// Pulling the sound out of a video as its own file. Same idea as FORMATS: one table, read by the app, the tests and
// scripts/check-ffmpeg.mjs (which only REPORTS these, a build without one just shows it as unavailable).
export type AudioTargetId = 'mp3' | 'aac' | 'flac' | 'opus'
export const AUDIO_TARGET_IDS: readonly AudioTargetId[] = ['mp3', 'aac', 'flac', 'opus']

export interface AudioTargetSpec {
  id: AudioTargetId
  /** Name on the button. */
  label: string
  /** The file type people know it by, shown next to the label ("MP3", "AAC (.m4a)"). */
  extension: string // with the dot
  /** Encoder name (a key of AUDIO_ENCODERS). Never shown to the person. */
  encoder: string
  /** Codec in ffprobe's naming: a source track with this codec is copied instead of converted. */
  codec: string
  /** Muxer name for -f, always passed explicitly (m4a is written by the "ipod" muxer, .opus by "ogg"). */
  muxer: string
  lossless: boolean
  /** Bit rate (kbit/s) used when the person does not choose one. 0 for lossless formats. */
  defaultKbps: number
  /** Most channels the format holds (equals the encoder's maxChannels, a test keeps them in step). More are mixed down, with a warning. */
  maxChannels: number
  /** The bit rates offered. Empty for lossless formats. */
  kbpsChoices: readonly number[]
  hint: string
}

export const AUDIO_TARGETS: Readonly<Record<AudioTargetId, AudioTargetSpec>> = {
  mp3: {
    id: 'mp3', label: 'MP3', extension: '.mp3', encoder: 'libmp3lame', codec: 'mp3', muxer: 'mp3', lossless: false,
    defaultKbps: 192, maxChannels: 2, kbpsChoices: [128, 192, 256, 320],
    hint: 'Plays on everything. Stereo at most.'
  },
  aac: {
    id: 'aac', label: 'AAC', extension: '.m4a', encoder: 'aac', codec: 'aac', muxer: 'ipod', lossless: false,
    defaultKbps: 128, maxChannels: 8, kbpsChoices: [96, 128, 192, 256],
    hint: 'Good quality for its size. Phones, Apple devices and most players.'
  },
  flac: {
    id: 'flac', label: 'FLAC', extension: '.flac', encoder: 'flac', codec: 'flac', muxer: 'flac', lossless: true,
    defaultKbps: 0, maxChannels: 8, kbpsChoices: [],
    hint: 'No quality loss, but big files.'
  },
  opus: {
    id: 'opus', label: 'Opus', extension: '.opus', encoder: 'libopus', codec: 'opus', muxer: 'ogg', lossless: false,
    defaultKbps: 96, maxChannels: 8, kbpsChoices: [64, 96, 128, 192],
    hint: 'Very good quality in small files. Needs a newer player.'
  }
}
export const isAudioTargetId = (v: unknown): v is AudioTargetId => typeof v === 'string' && (AUDIO_TARGET_IDS as readonly string[]).includes(v)

export interface AudioTargetAvailability { id: AudioTargetId; ok: boolean; missing: string[]; reason: string | null }
/** Same idea as formatAvailability: the muxer and the encoder the target needs. Reason is plain language, no engine names. */
export function audioTargetAvailability(id: AudioTargetId, caps: BuildCapabilities): AudioTargetAvailability {
  const t = AUDIO_TARGETS[id]
  const missing = [...(caps.muxers.has(t.muxer) ? [] : [t.muxer]), ...(caps.encoders.has(t.encoder) ? [] : [t.encoder])]
  return { id, ok: missing.length === 0, missing, reason: missing.length === 0 ? null : `${t.label} is not available: this installation is missing a component it needs.` }
}
