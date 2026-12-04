import { describe, expect, it } from 'vitest'
import { formatBytes, formatBytesDecimal } from './format'

describe('formatBytesDecimal (1 MB = 1,000,000 bytes)', () => {
  it('counts in thousands, unlike formatBytes', () => {
    expect(formatBytesDecimal(25_000_000)).toBe('25 MB')
    expect(formatBytes(25_000_000)).toBe('23.8 MB') // the 1,024-based figure Windows shows
    expect(formatBytesDecimal(23_750_000)).toBe('23.8 MB')
    expect(formatBytesDecimal(11_400_000)).toBe('11.4 MB')
  })
  it('picks the unit and drops a trailing .0', () => {
    expect(formatBytesDecimal(0)).toBe('0 B'); expect(formatBytesDecimal(999)).toBe('999 B'); expect(formatBytesDecimal(1000)).toBe('1 KB')
    expect(formatBytesDecimal(1_500_000_000)).toBe('1.5 GB'); expect(formatBytesDecimal(2_000_000_000)).toBe('2 GB')
  })
  it('shows a dash for unknown sizes', () => { expect(formatBytesDecimal(null)).toBe('–'); expect(formatBytesDecimal(NaN)).toBe('–') })
})
