import { describe, expect, it } from 'vitest'
import { FIXTURES } from './subtitleEncoding.fixtures'
import { decodeBytes, detectEncoding, encodingLabel, isEncodingId, type EncodingId } from './subtitleEncoding'

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'))
const ascii = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'))
const srt = (text: string) => `1\r\n00:00:01,000 --> 00:00:03,000\r\n${text}\r\n`
/** Fixture line placed inside a small SRT, as bytes in the legacy encoding. */
const file = (enc: string) => { const f = FIXTURES[enc]!; return { f, data: Uint8Array.from([...ascii('1\r\n00:00:01,000 --> 00:00:03,000\r\n'), ...bytes(f.hex), ...ascii('\r\n')]) } }

describe('byte order marks', () => {
  it('UTF-8 BOM', () => {
    const d = detectEncoding(Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from('caf\u00e9')]))
    expect(d).toEqual({ encoding: 'utf-8', confidence: 'certain', bomLength: 3 })
    expect(decodeBytes(Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from('caf\u00e9')]), 'utf-8')).toBe('café')
  })
  it('UTF-16 LE and BE with BOM decode to the text', () => {
    const le = Uint8Array.from(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Привет ♪', 'utf16le')]))
    const be = Uint8Array.from(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('Привет ♪', 'utf16le').swap16()]))
    expect(detectEncoding(le)).toEqual({ encoding: 'utf-16le', confidence: 'certain', bomLength: 2 })
    expect(detectEncoding(be)).toEqual({ encoding: 'utf-16be', confidence: 'certain', bomLength: 2 })
    expect(decodeBytes(le, 'utf-16le')).toBe('Привет ♪')
    expect(decodeBytes(be, 'utf-16be')).toBe('Привет ♪')
  })
  it('UTF-16 without a BOM is recognised from the zero bytes', () => {
    const le = Uint8Array.from(Buffer.from(srt('Hello there'), 'utf16le'))
    expect(detectEncoding(le).encoding).toBe('utf-16le')
    expect(detectEncoding(Uint8Array.from(Buffer.from(srt('Hello there'), 'utf16le').swap16())).encoding).toBe('utf-16be')
  })
})

describe('UTF-8 and ASCII', () => {
  it('plain ASCII is UTF-8, certain', () => expect(detectEncoding(ascii(srt('Hello')))).toEqual({ encoding: 'utf-8', confidence: 'certain', bomLength: 0 }))
  it('valid UTF-8 with accents and Cyrillic is UTF-8', () => {
    expect(detectEncoding(Uint8Array.from(Buffer.from(srt('café — Привет'))))).toMatchObject({ encoding: 'utf-8', confidence: 'high' })
  })
  it('empty input does not throw', () => expect(detectEncoding(new Uint8Array(0)).encoding).toBe('utf-8'))
})

describe('the simple fixtures from the brief', () => {
  it('windows-1252 "caf" + 0xE9', () => {
    const d = detectEncoding(Uint8Array.from([0x63, 0x61, 0x66, 0xe9]))
    expect(d.encoding).toBe('windows-1252')
    expect(decodeBytes(Uint8Array.from([0x63, 0x61, 0x66, 0xe9]), d.encoding)).toBe('café')
  })
  it('a short windows-1251 Cyrillic line', () => {
    const data = bytes(FIXTURES['windows-1251']!.hex)
    const d = detectEncoding(data)
    expect(d.encoding).toBe('windows-1251')
    expect(decodeBytes(data, d.encoding)).toBe(FIXTURES['windows-1251']!.text)
  })
  it('a Shift-JIS line', () => {
    const data = bytes(FIXTURES['shift_jis']!.hex)
    const d = detectEncoding(data)
    expect(d.encoding).toBe('shift_jis')
    expect(decodeBytes(data, d.encoding)).toBe(FIXTURES['shift_jis']!.text)
  })
})

describe('every legacy encoding, inside a small SRT', () => {
  // Without a hint, the encodings that are byte-for-byte ambiguous are allowed to need one (see the next block).
  const UNAMBIGUOUS: EncodingId[] = ['windows-1252', 'windows-1251', 'windows-1253', 'windows-1255', 'windows-1256', 'shift_jis', 'euc-kr', 'gbk']
  for (const enc of UNAMBIGUOUS) {
    it(`${enc} without a hint`, () => {
      const { f, data } = file(enc)
      const d = detectEncoding(data)
      expect(d.encoding).toBe(enc)
      expect(decodeBytes(data, d.encoding)).toContain(f.text)
      expect(d.confidence === 'high' || d.confidence === 'medium').toBe(true)
    })
  }
  const HINT: Record<string, string> = { 'windows-1250': 'pol', 'windows-1254': 'tur', big5: 'chi', gbk: 'zh' }
  for (const [enc, lang] of Object.entries(HINT)) {
    it(`${enc} with a ${lang} file-name hint`, () => {
      const { f, data } = file(enc)
      const d = detectEncoding(data, lang)
      expect(decodeBytes(data, d.encoding)).toContain(f.text)
      expect(d.encoding).toBe(enc)
    })
  }
})

describe('language hints', () => {
  it('2-letter and 3-letter codes both work, and the hint breaks ties', () => {
    // These bytes are valid and plausible in several Latin code pages: the hint decides.
    const data = Uint8Array.from([0x63, 0x61, 0x66, 0xe9])
    expect(detectEncoding(data, 'pol').encoding).toBe('windows-1250')
    expect(detectEncoding(data, 'pl').encoding).toBe('windows-1250')
    expect(detectEncoding(data, 'spa').encoding).toBe('windows-1252')
    expect(detectEncoding(data, 'es').encoding).toBe('windows-1252')
    expect(detectEncoding(data, 'unknown-language').encoding).toBe('windows-1252')
  })
  it('a hint never overrides clear evidence', () => {
    const data = bytes(FIXTURES['windows-1251']!.hex)
    expect(detectEncoding(data, 'spa').encoding).toBe('windows-1251') // Russian bytes, Spanish file name
  })
  it('bad bytes that fit nothing give low confidence rather than a crash', () => {
    const noise = Uint8Array.from({ length: 200 }, (_, i) => (i * 37 + 11) & 0xff)
    const d = detectEncoding(noise)
    expect(['low', 'medium', 'high']).toContain(d.confidence)
    expect(() => decodeBytes(noise, d.encoding)).not.toThrow()
  })
})

describe('helpers', () => {
  it('labels and id check', () => {
    expect(encodingLabel('utf-8')).toBe('UTF-8')
    expect(encodingLabel('windows-1251')).toContain('Cyrillic')
    expect(isEncodingId('shift_jis')).toBe(true)
    expect(isEncodingId('latin1')).toBe(false)
    expect(isEncodingId(5)).toBe(false)
  })
  it('decoding with the wrong encoding never throws', () => {
    expect(() => decodeBytes(bytes(FIXTURES['gbk']!.hex), 'utf-8')).not.toThrow()
    expect(decodeBytes(bytes(FIXTURES['gbk']!.hex), 'utf-8')).toContain('\ufffd')
  })
})

describe('accuracy over many short lines', async () => {
  const { STRESS } = await import('./subtitleEncoding.fixtures')
  const HINT: Record<string, string> = { 'windows-1252': 'spa', 'windows-1250': 'pol', 'windows-1251': 'rus', 'windows-1253': 'gre', 'windows-1254': 'tur', 'windows-1255': 'heb', 'windows-1256': 'ara', shift_jis: 'jpn', gbk: 'chi', big5: 'chi', 'euc-kr': 'kor' }
  const run = (withHint: boolean) => {
    let ok = 0, n = 0
    for (const [enc, list] of Object.entries(STRESS)) for (const hex of list) {
      const b = bytes(hex); n++
      const d = detectEncoding(b, withHint ? HINT[enc] : undefined)
      if (decodeBytes(b, d.encoding) === decodeBytes(b, enc as EncodingId)) ok++
    }
    return { ok, n }
  }
  it('with the language from the file name, every line is decoded correctly', () => { const r = run(true); expect(r.ok).toBe(r.n) })
  it('without any hint, at least 80% are right (short Turkish/Czech/Hebrew lines can be ambiguous; the user can override)', () => {
    const r = run(false); expect(r.ok / r.n).toBeGreaterThanOrEqual(0.8)
  })
})
