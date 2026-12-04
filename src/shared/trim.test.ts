import { describe, expect, it } from 'vitest'
import { checkTrim, formatTrimTime, parseTrimTime } from './trim'

describe('parseTrimTime', () => {
  it('accepts mm:ss, h:mm:ss, seconds and decimals', () => {
    expect(parseTrimTime('1:30')).toBe(90); expect(parseTrimTime('01:30')).toBe(90); expect(parseTrimTime('0:05')).toBe(5)
    expect(parseTrimTime('1:02:03')).toBe(3723); expect(parseTrimTime('90')).toBe(90); expect(parseTrimTime('1:05.5')).toBe(65.5)
    expect(parseTrimTime('')).toBe(0); expect(parseTrimTime('  ')).toBe(0); expect(parseTrimTime(' 2:00 ')).toBe(120)
    expect(parseTrimTime('75:00')).toBe(4500) // minutes may exceed 59 in the short form
  })
  it('rejects anything else', () => {
    for (const bad of ['abc', '1:60', '1:2:3:4', '-5', '1:5', ':30', '1:99:00', '1,5', '1:30:', '1h']) expect(parseTrimTime(bad), bad).toBeNull()
  })
})
describe('formatTrimTime', () => {
  it('formats', () => {
    expect(formatTrimTime(90)).toBe('1:30'); expect(formatTrimTime(3723)).toBe('1:02:03'); expect(formatTrimTime(5)).toBe('0:05')
    expect(formatTrimTime(65.5)).toBe('1:05.5'); expect(formatTrimTime(59.96)).toBe('1:00'); expect(formatTrimTime(-3)).toBe('0:00')
  })
})
describe('checkTrim', () => {
  it('gives the new duration', () => expect(checkTrim(100, 10, 5)).toEqual({ ok: true, newDurationSec: 85 }))
  it('skips when start + end is not shorter than the video', () => {
    for (const [d, s, e] of [[10, 6, 4], [10, 10, 0], [10, 7, 5]] as const) expect(checkTrim(d, s, e)).toMatchObject({ ok: false, reason: 'too-short' })
    expect(checkTrim(10, 6, 3.9)).toMatchObject({ ok: true })
  })
  it('unknown duration is a friendly error', () => {
    for (const d of [null, 0, NaN]) {
      const r = checkTrim(d, 1, 1)
      expect(r).toMatchObject({ ok: false, reason: 'unknown-duration' })
      expect(r.ok ? '' : r.message).toMatch(/could not find the length/)
    }
  })
})
