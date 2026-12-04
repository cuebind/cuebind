import { describe, expect, it } from 'vitest'
import { AUDIO_KBPS, VIDEO_KBPS } from './bitrate'
import { planConversion } from './planner'
import {
  BYTES_PER_MB, CONTAINER_OVERHEAD_KBPS, COPY_ONLY_MESSAGE, SIZE_SAFETY_MARGIN, TARGET_MB, UNKNOWN_DURATION_MESSAGE,
  audioKbpsTotal, checkTargetMB, clampTargetMB, estimateAudioKbps, mbToBytes, planTargetSize, rawVideoKbps, sizeNote, tooSmallMessage, underTargetReason
} from './targetSize'
import type { FormatId } from './formats'
import type { MediaInfo } from './types'

const info = (o: { dur?: number | null; v?: string; audio?: { codec: string; channels?: number | null; bitrate?: number | null; sampleRate?: number }[] } = {}): MediaInfo => {
  const audio = o.audio ?? [{ codec: 'aac', channels: 2, bitrate: null }]
  return {
    path: 'a.mkv', container: 'matroska,webm', durationSec: o.dur === undefined ? 100 : o.dur, sizeBytes: 500_000_000, bitrate: 1,
    video: { codec: o.v ?? 'h264', width: 1920, height: 1080, fps: 24 },
    audio: audio.map((a) => ({ codec: a.codec, language: null, channels: a.channels === undefined ? 2 : a.channels, bitrate: a.bitrate ?? null })),
    subtitles: [],
    detail: { video: { pixFmt: 'yuv420p', bitDepth: 8, fieldOrder: 'progressive', colorTransfer: null }, audio: audio.map((a) => ({ sampleRate: a.sampleRate ?? 48000, channelLayout: null, isDefault: false })), chapters: 0, attachedPics: 0, attachments: 0 }
  }
}
const planOf = (i: MediaInfo, format: FormatId = 'mkv', preset: 'smaller' | 'same' = 'smaller', audio: 'auto' | 'copy' | 'aac' = 'auto') => planConversion(i, format, { preset, audio, keepSubs: true })
const size = (i: MediaInfo, targetMB: number, audioKbps = 192, format: FormatId = 'mkv', preset: 'smaller' | 'same' = 'smaller', audio: 'auto' | 'copy' | 'aac' = 'auto') =>
  planTargetSize(i, planOf(i, format, preset, audio), { rateMode: 'size', targetMB, audioKbps })

describe('units and limits', () => {
  it('1 MB is 1,000,000 bytes', () => {
    expect(BYTES_PER_MB).toBe(1_000_000); expect(mbToBytes(25)).toBe(25_000_000); expect(mbToBytes(1)).toBe(1_000_000)
  })
  it('the wanted size is limited to 1 to 100000 MB, in whole MB', () => {
    expect(TARGET_MB).toMatchObject({ min: 1, max: 100_000, default: 25 })
    expect(clampTargetMB(0)).toBe(1); expect(clampTargetMB(-5)).toBe(1); expect(clampTargetMB(0.4)).toBe(1)
    expect(clampTargetMB(1e9)).toBe(100_000); expect(clampTargetMB(100_001)).toBe(100_000)
    expect(clampTargetMB(24.6)).toBe(25); expect(clampTargetMB(8)).toBe(8)
  })
  it('anything that is not a number becomes the default', () => {
    expect(clampTargetMB(NaN)).toBe(25); expect(clampTargetMB(Infinity)).toBe(25)
  })
  it('leaving the field says why it changed, only when the person could not have expected it', () => {
    expect(checkTargetMB(25)).toEqual({ value: 25, message: null })
    expect(checkTargetMB(24.6)).toEqual({ value: 25, message: null }) // plain rounding
    expect(checkTargetMB(0)).toEqual({ value: 1, message: 'The smallest size is 1 MB, so the target was set to 1 MB.' })
    expect(checkTargetMB(-3).value).toBe(1)
    expect(checkTargetMB(250_000)).toEqual({ value: 100_000, message: 'The largest size is 100,000 MB, so the target was set to 100,000 MB.' })
    expect(checkTargetMB(NaN)).toEqual({ value: 25, message: 'That is not a size, so it was set to 25 MB.' })
  })
})

describe('rawVideoKbps (the sum)', () => {
  it('shares the target over the length, takes off audio and container, after the safety margin', () => {
    expect(SIZE_SAFETY_MARGIN).toBe(0.05)
    // 25 MB over 100 s = 2000 kbit/s; 5% under = 1900; minus 128 audio and the container overhead.
    expect(rawVideoKbps({ targetBytes: 25_000_000, durationSec: 100, audioKbpsTotal: 128 })).toBeCloseTo(1900 - 128 - CONTAINER_OVERHEAD_KBPS, 6)
    expect(rawVideoKbps({ targetBytes: 25_000_000, durationSec: 100, audioKbpsTotal: 128 })).toBeCloseTo(1764, 6)
  })
  it('a longer file gets a smaller share', () => {
    const at = (s: number) => rawVideoKbps({ targetBytes: 25_000_000, durationSec: s, audioKbpsTotal: 128 })
    expect(at(200)).toBeLessThan(at(100))
  })
  it('goes negative when the audio alone is bigger than the target', () => {
    expect(rawVideoKbps({ targetBytes: 1_000_000, durationSec: 100, audioKbpsTotal: 192 })).toBeLessThan(0)
  })
})

describe('estimateAudioKbps (only used when the file does not say)', () => {
  it('uses typical rates by codec and scales with the channels', () => {
    expect(estimateAudioKbps('aac', 2)).toBe(128); expect(estimateAudioKbps('aac', 1)).toBe(64)
    expect(estimateAudioKbps('ac3', 6)).toBeGreaterThan(estimateAudioKbps('ac3', 2))
    expect(estimateAudioKbps('ac3', 6)).toBe(422)
    expect(estimateAudioKbps('flac', 2)).toBe(700); expect(estimateAudioKbps('flac', 6)).toBe(2100)
  })
  it('knows raw PCM exactly, and falls back for unknown codecs and channel counts', () => {
    expect(estimateAudioKbps('pcm_s16le', 2, 48000)).toBe(1536); expect(estimateAudioKbps('pcm_s16le', 2)).toBe(1536)
    expect(estimateAudioKbps('pcm_s24le', 2, 48000)).toBe(2304); expect(estimateAudioKbps('pcm_u8', 1, 8000)).toBe(64)
    expect(estimateAudioKbps('mystery', 2)).toBe(128); expect(estimateAudioKbps('aac', null)).toBe(128)
  })
})

describe('audioKbpsTotal', () => {
  it('re-encoded tracks cost the chosen audio bitrate, copied tracks their real source bitrate', () => {
    const i = info({ audio: [{ codec: 'ac3', channels: 6, bitrate: 448_000 }, { codec: 'dts', channels: 6, bitrate: 1_509_000 }] })
    const p = planOf(i, 'mp4') // MP4 holds AC-3 (copied) but not DTS (converted to AAC)
    expect(p.audio.map((a) => a.action)).toEqual(['copy', 'encode'])
    expect(audioKbpsTotal(p.audio, i, 160)).toBeCloseTo(448 + 160, 6)
  })
  it('estimates a copied track whose bit rate is missing, by codec and channels', () => {
    const i = info({ audio: [{ codec: 'ac3', channels: 6, bitrate: null }] })
    expect(audioKbpsTotal(planOf(i).audio, i, 192)).toBe(422)
  })
  it('counts every kept track', () => {
    const i = info({ audio: [{ codec: 'aac', bitrate: 128_000 }, { codec: 'aac', bitrate: 96_000 }] })
    expect(audioKbpsTotal(planOf(i).audio, i, 192)).toBeCloseTo(224, 6)
  })
  it('counts only the kept track when the format holds one audio track', () => {
    const i = info({ audio: [{ codec: 'aac', bitrate: 128_000 }, { codec: 'aac', bitrate: 96_000 }] })
    const p = planOf(i, 'wmv', 'same')
    expect(p.audio).toHaveLength(1)
    expect(audioKbpsTotal(p.audio, i, 192)).toBe(192) // WMV cannot hold AAC: the kept track is converted at the chosen bitrate
  })
  it('raw PCM that is converted has no bitrate setting, so it costs its real rate (the builder gives it no -b:a either)', () => {
    const i = info({ audio: [{ codec: 'aac', channels: 2, sampleRate: 44100 }] })
    const track = { ...planOf(i).audio[0]!, action: 'encode' as const, encoder: 'pcm_s16le', channels: null }
    expect(audioKbpsTotal([track], i, 192)).toBe(Math.round((44100 * 2 * 16) / 1000))
  })
  it('raw PCM that is copied costs its real bit rate, or its computed rate when the file does not say', () => {
    const real = info({ audio: [{ codec: 'pcm_s16le', channels: 2, bitrate: 1_536_000 }] }), guess = info({ audio: [{ codec: 'pcm_s16le', channels: 2, bitrate: null }] })
    expect(audioKbpsTotal(planOf(real, 'mkv').audio, real, 192)).toBe(1536)
    expect(audioKbpsTotal(planOf(guess, 'mkv').audio, guess, 192)).toBe(1536)
  })
  it('is 0 without audio', () => { const i = info({ audio: [] }); expect(audioKbpsTotal(planOf(i).audio, i, 192)).toBe(0) })
})

describe('planTargetSize', () => {
  it('works out the video bitrate of one file from its length', () => {
    const r = size(info({ dur: 100, audio: [{ codec: 'aac', bitrate: 128_000 }] }), 25)
    expect(r).toMatchObject({ kind: 'ok', videoKbps: 1764 })
    if (r.kind === 'ok') expect(r.estimatedBytes).toBe(Math.round((100 * (1764 + 128 + CONTAINER_OVERHEAD_KBPS) * 1000) / 8)) // 23.75 MB: 5% under 25
  })
  it('every file gets its own bitrate', () => {
    const a = size(info({ dur: 100 }), 25), b = size(info({ dur: 400 }), 25)
    expect(a.kind === 'ok' && b.kind === 'ok' && a.videoKbps > b.videoKbps).toBe(true)
  })
  it('uses the chosen audio bitrate only for converted audio', () => {
    const copied = size(info({ audio: [{ codec: 'aac', bitrate: 128_000 }] }), 25, 320) // AAC fits MKV: copied, audio setting does not matter
    const converted = size(info({ audio: [{ codec: 'aac', bitrate: 128_000 }] }), 25, 96, 'mkv', 'smaller', 'aac')
    expect(copied).toMatchObject({ kind: 'ok', videoKbps: 1900 - 128 - CONTAINER_OVERHEAD_KBPS })
    expect(converted).toMatchObject({ kind: 'ok', videoKbps: 1900 - 96 - CONTAINER_OVERHEAD_KBPS })
  })
  it('is not applicable outside size mode', () => {
    const i = info()
    for (const rateMode of ['crf', 'bitrate'] as const) expect(planTargetSize(i, planOf(i), { rateMode, targetMB: 25, audioKbps: 192 })).toEqual({ kind: 'not-applicable' })
  })
  it('is not applicable when the video is only copied, even with an unknown length', () => {
    const i = info({ dur: null })
    expect(size(i, 25, 192, 'mp4', 'same')).toEqual({ kind: 'not-applicable' }) // H.264 into MP4: copied
  })
  it('is not applicable for a file that cannot be converted', () => {
    const i = info()
    expect(size(i, 25, 192, 'avi', 'smaller')).toEqual({ kind: 'not-applicable' }) // AVI cannot hold H.265: plan error
  })
  it('cannot work out a bitrate when the length is unknown, zero or not a number', () => {
    for (const dur of [null, 0, -3, NaN, Infinity]) expect(size(info({ dur }), 25), String(dur)).toEqual({ kind: 'unknown-duration' })
  })
  it('warns and still uses the minimum when the target is too small for the length', () => {
    // 8 MB over 2 hours is under 9 kbit/s in total.
    const r = size(info({ dur: 7200 }), 8)
    expect(r.kind).toBe('too-small')
    if (r.kind !== 'too-small') return
    expect(r.videoKbps).toBe(VIDEO_KBPS.min)
    expect(r.wantedKbps).toBeLessThan(VIDEO_KBPS.min)
    // what the file will really weigh at the minimum: (200 + audio + container) x 7200 s
    expect(r.estimatedBytes).toBe(Math.round((7200 * (VIDEO_KBPS.min + 128 + CONTAINER_OVERHEAD_KBPS) * 1000) / 8))
    expect(r.estimatedBytes).toBeGreaterThan(mbToBytes(8))
  })
  it('exactly the minimum is fine; one step under is too small', () => {
    // Pick the length where the wanted bitrate is just above and just under 200 kbit/s (audio 128 copied, 25 MB).
    const wanted = (s: number) => rawVideoKbps({ targetBytes: 25_000_000, durationSec: s, audioKbpsTotal: 128 })
    const s = (25_000_000 * 0.95 * 8) / 1000 / (VIDEO_KBPS.min + 128 + CONTAINER_OVERHEAD_KBPS)
    expect(wanted(s)).toBeCloseTo(VIDEO_KBPS.min, 6)
    expect(size(info({ dur: s - 1, audio: [{ codec: 'aac', bitrate: 128_000 }] }), 25).kind).toBe('ok')
    expect(size(info({ dur: s + 1, audio: [{ codec: 'aac', bitrate: 128_000 }] }), 25).kind).toBe('too-small')
  })
  it('a very big target is limited by the highest allowed bitrate', () => {
    const r = size(info({ dur: 10 }), 100_000)
    expect(r).toMatchObject({ kind: 'ok', videoKbps: VIDEO_KBPS.max })
  })
  it('limits the target and the audio bitrate it was given', () => {
    const lowAudio = size(info(), 25, 1, 'mkv', 'smaller', 'aac'), highAudio = size(info(), 25, 99999, 'mkv', 'smaller', 'aac')
    expect(lowAudio.kind === 'ok' && lowAudio.audioKbps).toBe(AUDIO_KBPS.min); expect(highAudio.kind === 'ok' && highAudio.audioKbps).toBe(AUDIO_KBPS.max)
    expect(size(info(), 0)).toEqual(size(info(), 1)) // 0 MB is read as the smallest allowed size, 1 MB
    expect(size(info(), NaN)).toEqual(size(info(), 25)) // not a number is read as the default
  })
})

describe('plain-language notes', () => {
  it('too small: names the target and the size the file will really have', () => {
    expect(tooSmallMessage(8, 11_400_000)).toBe('Too long for 8 MB at a watchable quality. The result will be about 11.4 MB.')
    expect(tooSmallMessage(8, 2_000_000_000)).toBe('Too long for 8 MB at a watchable quality. The result will be about 2 GB.')
  })
  it('one note per situation', () => {
    expect(sizeNote({ kind: 'unknown-duration' }, 25, false)).toEqual({ kind: 'block', text: 'Cannot work out a bitrate because the length is unknown.' })
    expect(UNKNOWN_DURATION_MESSAGE).toBe('Cannot work out a bitrate because the length is unknown.')
    expect(sizeNote({ kind: 'too-small', videoKbps: 200, audioKbps: 128, estimatedBytes: 11_400_000, wantedKbps: 12 }, 8, false)).toEqual({ kind: 'warn', text: 'Too long for 8 MB at a watchable quality. The result will be about 11.4 MB.' })
    expect(sizeNote({ kind: 'not-applicable' }, 25, true)).toEqual({ kind: 'info', text: COPY_ONLY_MESSAGE })
    expect(sizeNote({ kind: 'not-applicable' }, 25, false)).toBeNull() // not size mode, or not convertible: nothing to say here
    expect(sizeNote({ kind: 'ok', videoKbps: 1764, audioKbps: 192, estimatedBytes: 1 }, 25, false)).toBeNull()
  })
  it('a file at or under the target is "Already under"', () => {
    expect(underTargetReason(24_999_999, 25)).toBe('Already under 25 MB')
    expect(underTargetReason(25_000_000, 25)).toBe('Already under 25 MB') // exactly the target
    expect(underTargetReason(25_000_001, 25)).toBeNull()
    expect(underTargetReason(null, 25)).toBeNull()
    expect(underTargetReason(1, 0)).toBe('Already under 1 MB') // the limits apply here too
  })
})
