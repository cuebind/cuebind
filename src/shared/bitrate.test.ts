import { describe, expect, it } from 'vitest'
import { AUDIO_KBPS, VIDEO_KBPS, clampKbps, estimateBytes } from './bitrate'

describe('clampKbps', () => {
  it('keeps values in range, rounded to whole kbit/s', () => {
    expect(clampKbps(2500.6, VIDEO_KBPS)).toBe(2501)
    expect(clampKbps(1, VIDEO_KBPS)).toBe(VIDEO_KBPS.min)
    expect(clampKbps(1e9, AUDIO_KBPS)).toBe(AUDIO_KBPS.max)
  })
  it('falls back to the default for non-numbers', () => {
    expect(clampKbps(NaN, VIDEO_KBPS)).toBe(VIDEO_KBPS.default)
    expect(clampKbps(Infinity, AUDIO_KBPS)).toBe(AUDIO_KBPS.default)
  })
})

describe('estimateBytes', () => {
  it('turns bitrate and duration into bytes', () => {
    // 1 hour at 2000 + 192 kbit/s = 2192 kbit/s -> 986.4 MB (decimal)
    expect(estimateBytes(3600, 2000, 192)).toBe(986_400_000)
    expect(estimateBytes(0, 2000, 192)).toBe(0)
  })
})
