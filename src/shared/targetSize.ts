// Target file size: turns "make this file about N MB" into a video bitrate for ONE file. Pure.
// buildConvertArgs calls planTargetSize (so a real job and the Preview use the same number) and so does the Convert page (row notes and
// the batch estimate), so what the list promises and what the job does cannot disagree.
//
//   totalKbps = targetBytes x 8 / 1000 / durationSec
//   videoKbps = totalKbps - audioKbpsTotal - CONTAINER_OVERHEAD_KBPS
//
// 1 MB = 1,000,000 bytes. Subtitles and chapters are ignored: they are tiny next to the picture.
import { AUDIO_KBPS, VIDEO_KBPS, clampKbps, estimateBytes } from './bitrate'
import { formatBytesDecimal } from './format'
import type { AudioPlan, ConversionPlan } from './planner'
import type { MediaInfo, RateMode } from './types'

export const BYTES_PER_MB = 1_000_000
/** Allowed range for the wanted size, in whole MB. */
export const TARGET_MB = { min: 1, max: 100_000, default: 25 } as const
/** Aim this much under the wanted size (a fraction): one-pass encoding overshoots a little, so 5% under makes landing over the target rare. */
export const SIZE_SAFETY_MARGIN = 0.05
/**
 * Bits the container itself adds (block headers, sample tables, index), in kbit/s, taken off the video's share.
 * About 70 packets a second (24 fps video plus AAC audio) at roughly 14 bytes each is 8 kbit/s, for MP4 and MKV alike.
 */
export const CONTAINER_OVERHEAD_KBPS = 8

export const UNKNOWN_DURATION_MESSAGE = 'Cannot work out a bitrate because the length is unknown.'
export const COPY_ONLY_MESSAGE = 'This file is only copied, so the target size does not apply to it.'

export const mbToBytes = (mb: number): number => Math.round(mb * BYTES_PER_MB)

/** Whole MB within the allowed range. Anything that is not a number falls back to the default, so bad input never reaches the builder. */
export function clampTargetMB(value: number): number {
  const n = Number.isFinite(value) ? Math.round(value) : TARGET_MB.default
  return Math.min(TARGET_MB.max, Math.max(TARGET_MB.min, n))
}

/**
 * What happens when the person leaves the size field: the value to keep, and a plain sentence when it was changed in a way they could
 * not have expected (shown next to the field). Rounding to whole MB needs no sentence.
 */
export function checkTargetMB(value: number): { value: number; message: string | null } {
  const limit = (mb: number) => mb.toLocaleString('en-US')
  if (!Number.isFinite(value)) return { value: TARGET_MB.default, message: `That is not a size, so it was set to ${TARGET_MB.default} MB.` }
  const v = clampTargetMB(value)
  if (Math.round(value) < TARGET_MB.min) return { value: v, message: `The smallest size is ${limit(TARGET_MB.min)} MB, so the target was set to ${limit(TARGET_MB.min)} MB.` }
  if (Math.round(value) > TARGET_MB.max) return { value: v, message: `The largest size is ${limit(TARGET_MB.max)} MB, so the target was set to ${limit(TARGET_MB.max)} MB.` }
  return { value: v, message: null }
}

// ---------- audio ----------
// Typical stereo bit rates (kbit/s) for the day the file does not say what its audio costs. The first group is lossy and scales gently
// with the channel count (5.1 is about 2.2 x stereo); the second is lossless and scales with the channel count.
const LOSSY_STEREO_KBPS: Record<string, number> = { aac: 128, mp3: 128, mp2: 192, opus: 96, vorbis: 112, ac3: 192, eac3: 192, dts: 345, wmav2: 128, wmapro: 192 }
const LOSSLESS_STEREO_KBPS: Record<string, number> = { flac: 700, alac: 700, truehd: 1000, mlp: 1000 }
const DEFAULT_LOSSY_STEREO_KBPS = 128

/** Raw PCM: sample rate x channels x bits, from names like pcm_s16le. */
function pcmKbps(codec: string, channels: number, sampleRate: number): number {
  const bits = codec === 'pcm_u8' || codec === 'pcm_s8' ? 8 : Number(/(\d{2})/.exec(codec)?.[1]) || 16
  return Math.round((sampleRate * channels * bits) / 1000)
}

/** A guess at one audio track's bit rate from its codec and channel count. Used only when the file does not report the real one. */
export function estimateAudioKbps(codec: string, channels: number | null, sampleRate: number | null = null): number {
  const ch = channels && channels > 0 ? channels : 2
  if (codec.startsWith('pcm_')) return pcmKbps(codec, ch, sampleRate && sampleRate > 0 ? sampleRate : 48_000)
  const lossless = LOSSLESS_STEREO_KBPS[codec]
  if (lossless !== undefined) return Math.round((lossless * ch) / 2)
  const base = LOSSY_STEREO_KBPS[codec] ?? DEFAULT_LOSSY_STEREO_KBPS
  return Math.round(ch <= 2 ? (base * ch) / 2 : base * (1 + (ch - 2) * 0.3))
}

/**
 * What the kept audio tracks will cost, in kbit/s: the chosen audio bitrate for every track that is converted (raw PCM has no bitrate
 * setting, so it costs its real rate), and the source's own bit rate for every track that is copied.
 */
export function audioKbpsTotal(tracks: AudioPlan[], info: MediaInfo, audioKbps: number): number {
  let sum = 0
  for (const t of tracks) {
    const src = info.audio[t.index]
    const detail = info.detail?.audio[t.index]
    if (t.action === 'encode') {
      sum += t.encoder?.startsWith('pcm_') ? pcmKbps(t.encoder, t.channels ?? src?.channels ?? 2, detail?.sampleRate ?? 48_000) : audioKbps
    } else {
      sum += src?.bitrate && src.bitrate > 0 ? src.bitrate / 1000 : estimateAudioKbps(t.sourceCodec, src?.channels ?? null, detail?.sampleRate ?? null)
    }
  }
  return sum
}

// ---------- the sum ----------
export interface SizeInput { targetBytes: number; durationSec: number; audioKbpsTotal: number }

/**
 * The video bitrate (kbit/s) that lands near the target: the wanted size with the safety margin taken off, shared out over the
 * length of the file, minus audio and container. Not rounded and not limited: it can be fractional, or negative when the audio alone
 * is bigger than the target. Needs a duration above 0.
 */
export function rawVideoKbps(i: SizeInput): number {
  const totalKbps = (i.targetBytes * (1 - SIZE_SAFETY_MARGIN) * 8) / 1000 / i.durationSec
  return totalKbps - i.audioKbpsTotal - CONTAINER_OVERHEAD_KBPS
}

export type TargetSizeResult =
  /** Not size mode, or the video is only copied: the target does not apply. */
  | { kind: 'not-applicable' }
  /** No usable length, so no bitrate can be worked out. */
  | { kind: 'unknown-duration' }
  /** videoKbps is what the encode uses; estimatedBytes is about what the file will weigh. */
  | { kind: 'ok'; videoKbps: number; audioKbps: number; estimatedBytes: number }
  /** The wanted size needs less than the minimum bitrate: the encode still uses the minimum, so the file ends up bigger than wanted. */
  | { kind: 'too-small'; videoKbps: number; audioKbps: number; estimatedBytes: number; wantedKbps: number }

export interface SizeSettings { rateMode: RateMode; targetMB: number; audioKbps: number }

/**
 * Decides the video bitrate of one file in Target file size mode. `plan` is the conversion plan of that file: only a file whose video
 * is re-encoded is affected.
 */
export function planTargetSize(info: MediaInfo, plan: ConversionPlan, s: SizeSettings): TargetSizeResult {
  if (s.rateMode !== 'size' || plan.error || !plan.video || plan.video.action !== 'encode') return { kind: 'not-applicable' }
  const duration = info.durationSec
  if (duration === null || !Number.isFinite(duration) || duration <= 0) return { kind: 'unknown-duration' }
  const audioKbps = clampKbps(s.audioKbps, AUDIO_KBPS)
  const audioTotal = audioKbpsTotal(plan.audio, info, audioKbps)
  const wantedKbps = rawVideoKbps({ targetBytes: mbToBytes(clampTargetMB(s.targetMB)), durationSec: duration, audioKbpsTotal: audioTotal })
  // Same limits as the Target bitrate option, so nothing odd ever reaches the encoder.
  const videoKbps = clampKbps(wantedKbps, VIDEO_KBPS)
  const estimatedBytes = estimateBytes(duration, videoKbps, audioTotal + CONTAINER_OVERHEAD_KBPS)
  return wantedKbps < VIDEO_KBPS.min ? { kind: 'too-small', videoKbps, audioKbps, estimatedBytes, wantedKbps } : { kind: 'ok', videoKbps, audioKbps, estimatedBytes }
}

// ---------- words ----------
export const tooSmallMessage = (targetMB: number, estimatedBytes: number): string =>
  `Too long for ${targetMB} MB at a watchable quality. The result will be about ${formatBytesDecimal(estimatedBytes)}.`

export interface SizeNote { kind: 'info' | 'warn' | 'block'; text: string }

/** The plain-language note shown with a file in size mode, or null when there is nothing to say. */
export function sizeNote(r: TargetSizeResult, targetMB: number, videoCopied: boolean): SizeNote | null {
  if (r.kind === 'unknown-duration') return { kind: 'block', text: UNKNOWN_DURATION_MESSAGE }
  if (r.kind === 'too-small') return { kind: 'warn', text: tooSmallMessage(targetMB, r.estimatedBytes) }
  if (r.kind === 'not-applicable' && videoCopied) return { kind: 'info', text: COPY_ONLY_MESSAGE }
  return null
}

/** "Already under 25 MB" for a file that already weighs the target or less, else null. The compare uses the stated target, without the safety margin. */
export function underTargetReason(sizeBytes: number | null, targetMB: number): string | null {
  const mb = clampTargetMB(targetMB)
  return sizeBytes !== null && sizeBytes <= mbToBytes(mb) ? `Already under ${mb} MB` : null
}
