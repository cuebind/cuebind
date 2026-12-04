import { describe, expect, it } from 'vitest'
import { audioOk, extContainer, skipReason, videoOk } from './compat'
import type { MediaInfo } from './types'

const mk = (path: string, v: string, h = 1080, a = ['aac']): MediaInfo => ({ path, container: '', durationSec: 1, sizeBytes: 1, bitrate: 1,
  video: { codec: v, width: 1, height: h, fps: 1 }, audio: a.map((codec) => ({ codec, language: null, channels: 2, bitrate: null })), subtitles: [] })

describe('compat', () => {
  it('knows container limits', () => {
    expect(videoOk('mkv', 'anything')).toBe(true); expect(videoOk('webm', 'h264')).toBe(false); expect(audioOk('mp4', 'dts')).toBe(false)
  })
  it('detects container by extension', () => { expect(extContainer('a\\b.M4V')).toBe('mp4'); expect(extContainer('x.avi')).toBeNull() })
  it('offers to skip files that need no work', () => {
    expect(skipReason(mk('a.mkv', 'hevc'), 'smaller', 'mkv')).toBe('Already H.265')
    expect(skipReason(mk('a.mkv', 'h264'), 'smaller', 'mkv')).toBeNull()
    expect(skipReason(mk('a.mp4', 'h264'), 'same', 'mp4')).toBe('Already in this format')
  })
})

describe('skipReason with a resolution cap', () => {
  const hevc = (w: number, h: number): MediaInfo => ({ path: 'a.mkv', container: 'matroska,webm', durationSec: 10, sizeBytes: 1, bitrate: 1, video: { codec: 'hevc', width: w, height: h, fps: 24 }, audio: [], subtitles: [] })
  it('still skips an H.265 file when the cap changes nothing', () => {
    expect(skipReason(hevc(1920, 1080), 'smaller', 'mkv')).toBe('Already H.265')
    expect(skipReason(hevc(1280, 720), 'smaller', 'mkv', { maxHeight: 1080 })).toBe('Already H.265')
  })
  it('does not skip an H.265 file that the cap will shrink', () => {
    expect(skipReason(hevc(3840, 2160), 'smaller', 'mkv', { maxHeight: 1080 })).toBeNull()
  })
  it('Same quality: a file in the right format is not \"already in this format\" when it will be resized', () => {
    expect(skipReason({ ...hevc(1920, 1080), video: { codec: 'h264', width: 1920, height: 1080, fps: 24 } }, 'same', 'mkv', { maxHeight: 720 })).toBeNull()
  })
})

describe('skipReason with Target file size', () => {
  const clip = (codec: string, sizeBytes: number | null, path = 'a.mkv'): MediaInfo => ({ ...mk(path, codec), durationSec: 100, sizeBytes })
  const size = (targetMB: number) => ({ rateMode: 'size' as const, targetMB })
  it('skips a file that already weighs the target or less, and says so in plain words', () => {
    expect(skipReason(clip('h264', 10_000_000), 'smaller', 'mkv', size(25))).toBe('Already under 25 MB')
    expect(skipReason(clip('h264', 25_000_000), 'smaller', 'mkv', size(25))).toBe('Already under 25 MB') // exactly at the target
    expect(skipReason(clip('h264', 25_000_001), 'smaller', 'mkv', size(25))).toBeNull()
  })
  it('1 MB is 1,000,000 bytes', () => {
    expect(skipReason(clip('h264', 8_000_000), 'smaller', 'mkv', size(8))).toBe('Already under 8 MB')
    expect(skipReason(clip('h264', 8_388_608), 'smaller', 'mkv', size(8))).toBeNull() // 8 MiB is over 8 MB
  })
  it('names the wanted size, not the file size', () => { expect(skipReason(clip('h264', 1), 'smaller', 'mkv', size(50))).toBe('Already under 50 MB') })
  it('an H.265 file over the target is NOT skipped (the person asked for a size), one under it is', () => {
    expect(skipReason(clip('hevc', 40_000_000), 'smaller', 'mkv', size(25))).toBeNull()
    expect(skipReason(clip('hevc', 10_000_000), 'smaller', 'mkv', size(25))).toBe('Already under 25 MB')
    expect(skipReason(clip('hevc', 40_000_000), 'smaller', 'mkv')).toBe('Already H.265') // the other modes are unchanged
    expect(skipReason(clip('hevc', 40_000_000), 'smaller', 'mkv', { rateMode: 'bitrate' })).toBe('Already H.265')
  })
  it('does not skip a file for being small when its video is only copied (that is a format change, not a size job)', () => {
    expect(skipReason(clip('h264', 1_000_000, 'a.mkv'), 'same', 'mp4', size(25))).toBeNull() // MKV to MP4, video copied
    expect(skipReason(clip('h264', 1_000_000, 'a.mp4'), 'same', 'mp4', size(25))).toBe('Already in this format') // the old reason still applies
  })
  it('skips a small file that Same quality would re-encode', () => {
    expect(skipReason(clip('vp8', 1_000_000), 'same', 'mp4', size(25))).toBe('Already under 25 MB')
  })
  it('never skips a file whose size is unknown', () => { expect(skipReason(clip('h264', null), 'smaller', 'mkv', size(25))).toBeNull() })
  it('outside size mode nothing changes', () => {
    for (const rateMode of ['crf', 'bitrate'] as const) expect(skipReason(clip('h264', 1), 'smaller', 'mkv', { rateMode, targetMB: 25 })).toBeNull()
  })
  it('a resolution cap still counts as work for an H.265 file over the target; a small file is skipped anyway', () => {
    const big = { ...clip('hevc', 40_000_000), video: { codec: 'hevc', width: 3840, height: 2160, fps: 24 } }
    expect(skipReason(big, 'smaller', 'mkv', { ...size(25), maxHeight: 1080 })).toBeNull()
  })
})
