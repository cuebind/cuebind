import { describe, expect, it } from 'vitest'
import { estimatePreview, formatApproxDuration, sampleWindow } from './preview'

describe('sampleWindow', () => {
  it('15 s at 40% of the file', () => {
    expect(sampleWindow(100)).toEqual({ startSec: 40, durationSec: 15 })
    expect(sampleWindow(3600)).toEqual({ startSec: 1440, durationSec: 15 })
    expect(sampleWindow(30)).toEqual({ startSec: 12, durationSec: 15 })
  })
  it('always ends inside the file', () => {
    for (const d of [30, 31, 45, 100, 7200]) { const w = sampleWindow(d)!; expect(w.startSec + w.durationSec).toBeLessThanOrEqual(d) }
  })
  it('from 0 when the file is shorter than 30 s; the sample never exceeds the file', () => {
    expect(sampleWindow(29.9)).toEqual({ startSec: 0, durationSec: 15 })
    expect(sampleWindow(12)).toEqual({ startSec: 0, durationSec: 12 })
    expect(sampleWindow(0.5)).toEqual({ startSec: 0, durationSec: 0.5 })
  })
  it('null when the length is unknown', () => { for (const d of [null, 0, -1, NaN]) expect(sampleWindow(d)).toBeNull() })
})

describe('estimatePreview', () => {
  const m = { sampleOutBytes: 1_000_000, sampleSec: 15, durationSec: 1500, originalBytes: 400_000_000, elapsedMs: 5000 }
  it('estimated size = sample bytes x duration / sample duration', () => {
    const e = estimatePreview(m)
    expect(e.estimatedBytes).toBe(100_000_000)
    expect(e.percentSaved).toBeCloseTo(75, 5)
    expect(e.originalSampleBytes).toBe(4_000_000)
  })
  it('encode time comes from the measured speed', () => {
    const e = estimatePreview(m) // 15 s in 5 s = 3x realtime; 1500 s of video -> 500 s
    expect(e.speedX).toBeCloseTo(3, 9); expect(e.estimatedEncodeSec).toBeCloseTo(500, 6)
  })
  it('a result bigger than the original is a negative saving', () => {
    expect(estimatePreview({ ...m, sampleOutBytes: 10_000_000 }).percentSaved).toBeLessThan(0)
  })
  it('copes with missing numbers', () => {
    expect(estimatePreview({ ...m, originalBytes: 0 }).percentSaved).toBeNull()
    const z = estimatePreview({ ...m, elapsedMs: 0 }); expect(z.speedX).toBeNull(); expect(z.estimatedEncodeSec).toBeNull()
    expect(estimatePreview({ ...m, sampleSec: 0 }).estimatedBytes).toBe(0)
  })
  it('rough time wording', () => {
    expect(formatApproxDuration(20)).toBe('about 20 s'); expect(formatApproxDuration(0.2)).toBe('about 1 s')
    expect(formatApproxDuration(300)).toBe('about 5 min'); expect(formatApproxDuration(3900)).toBe('about 1 h 05 min')
  })
})
