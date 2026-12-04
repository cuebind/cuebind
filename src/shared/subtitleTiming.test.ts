import { describe, expect, it } from 'vitest'
import {
  NO_TIMING, SPEED_PRESETS, formatClock, isNoTiming, parseCues, previewCues, retimeMs, retimeText, sanitizeTiming, subtitleFormat, type Timing
} from './subtitleTiming'

const t = (offsetMs = 0, speedFactor = 1): Timing => ({ offsetMs, speedFactor })
const SRT = '1\n00:00:01,000 --> 00:00:03,500\nHello\n\n2\n00:01:00,250 --> 00:01:02,000\nSecond\nline\n\n3\n01:00:00,000 --> 01:00:01,001\nLast\n'

describe('formula', () => {
  it('newTime = oldTime x speed + offset, in whole milliseconds', () => {
    expect(retimeMs(10_000, t(500, 1))).toBe(10_500)
    expect(retimeMs(10_000, t(0, 1.5))).toBe(15_000)
    expect(retimeMs(10_000, t(-2000, 2))).toBe(18_000) // speed first, then offset
    expect(retimeMs(1, t(0, 1.0427083))).toBe(1)
  })
  it('frame-rate presets are exact ratios', () => {
    const f = Object.fromEntries(SPEED_PRESETS.map((p) => [p.id, p.factor]))
    expect(f['25-23976']).toBeCloseTo(1.0427083, 6)
    expect(f['23976-25']).toBeCloseTo(0.9590410, 6)
    expect(f['24-25']).toBe(0.96)
    expect(f['25-24']).toBeCloseTo(1.0416667, 6)
    expect(f['30-2997']).toBeCloseTo(1.001, 9)
    expect(f['2997-30']).toBeCloseTo(0.999001, 6)
    expect(SPEED_PRESETS).toHaveLength(6)
    // a 25 fps subtitle at 1 hour lands where the same frame is on a 23.976 fps video
    expect(retimeMs(3_600_000, t(0, f['25-23976']))).toBe(3_753_750)
  })
  it('sanitizeTiming rejects nonsense', () => {
    expect(sanitizeTiming({ offsetMs: NaN, speedFactor: 0 })).toEqual(NO_TIMING)
    expect(sanitizeTiming({ offsetMs: 1e12, speedFactor: 5 })).toEqual({ offsetMs: 86_400_000, speedFactor: 1 })
    expect(sanitizeTiming(undefined)).toEqual(NO_TIMING)
    expect(sanitizeTiming({ offsetMs: 1500.4, speedFactor: 1.04 })).toEqual({ offsetMs: 1500, speedFactor: 1.04 })
    expect(isNoTiming(NO_TIMING)).toBe(true); expect(isNoTiming(t(1))).toBe(false)
  })
  it('formats by extension', () => {
    expect(subtitleFormat('a.SRT')).toBe('srt'); expect(subtitleFormat('a.vtt')).toBe('vtt')
    expect(subtitleFormat('a.ass')).toBe('ass'); expect(subtitleFormat('a.ssa')).toBe('ass'); expect(subtitleFormat('a.txt')).toBeNull()
    expect(formatClock(3_723_456)).toBe('1:02:03.456')
  })
})

describe('SRT', () => {
  it('shifts with millisecond precision and leaves text untouched', () => {
    const r = retimeText(SRT, 'srt', t(1500))
    expect(r.cues).toBe(3); expect(r.dropped).toBe(0)
    expect(r.text).toBe('1\n00:00:02,500 --> 00:00:05,000\nHello\n\n2\n00:01:01,750 --> 00:01:03,500\nSecond\nline\n\n3\n01:00:01,500 --> 01:00:02,501\nLast\n')
  })
  it('applies the speed factor', () => {
    const r = retimeText(SRT, 'srt', t(0, 24 / 25))
    expect(r.text).toContain('00:00:00,960 --> 00:00:03,360')
    expect(r.text).toContain('00:57:36,000 --> 00:57:36,961')
  })
  it('keeps CRLF line endings, and a missing final line break', () => {
    const crlf = SRT.replace(/\n/g, '\r\n').trimEnd()
    const r = retimeText(crlf, 'srt', t(1000)).text
    expect(r).toContain('00:00:02,000 --> 00:00:04,500\r\nHello\r\n\r\n2\r\n')
    expect(r.endsWith('Last')).toBe(true)
    expect(r.replace(/\r\n/g, '').includes('\n')).toBe(false)
  })
  it('zero change is byte-identical', () => {
    expect(retimeText(SRT, 'srt', NO_TIMING).text).toBe(SRT)
    expect(retimeText(SRT.replace(/\n/g, '\r\n'), 'srt', NO_TIMING).text).toBe(SRT.replace(/\n/g, '\r\n'))
  })
  it('clamps negative starts to 0', () => {
    const r = retimeText(SRT, 'srt', t(-2000))
    expect(r.text).toContain('1\n00:00:00,000 --> 00:00:01,500\nHello')
    expect(r.dropped).toBe(0)
  })
  it('drops cues that end at or before 0 and renumbers', () => {
    const r = retimeText(SRT, 'srt', t(-3500)) // cue 1 ends exactly at 0
    expect(r.dropped).toBe(1)
    expect(r.text).toBe('1\n00:00:56,750 --> 00:00:58,500\nSecond\nline\n\n2\n00:59:56,500 --> 00:59:57,501\nLast\n')
    const first = retimeText(SRT, 'srt', t(-62_000)) // cues 1 and 2 are gone
    expect(first.dropped).toBe(2)
    expect(first.text).toBe('1\n00:58:58,000 --> 00:58:59,001\nLast\n')
  })
  it('dropping the last cue leaves a clean end', () => {
    const r = retimeText('1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:10,000 --> 00:00:11,000\nB\n', 'srt', t(-1500))
    expect(r.dropped).toBe(0) // ends at 0.5 s: kept, clamped
    const r2 = retimeText('1\n00:00:10,000 --> 00:00:11,000\nA\n\n2\n00:00:01,000 --> 00:00:02,000\nB\n', 'srt', t(-5000))
    expect(r2.text).toBe('1\n00:00:05,000 --> 00:00:06,000\nA\n')
    expect(r2.dropped).toBe(1)
  })
  it('handles one-digit hours, dots and short fractions, and ignores garbage lines', () => {
    const r = retimeText('1\n0:00:01.5 --> 0:00:02.25\nx\n\nnot a time --> nope\n', 'srt', t(1000))
    expect(r.text).toContain('00:00:02,500 --> 00:00:03,250')
    expect(r.cues).toBe(1)
  })
})

describe('VTT', () => {
  const VTT = 'WEBVTT\n\nNOTE a comment 00:00:01.000 --> 00:00:02.000\n\nintro\n00:01.000 --> 00:02.500 align:start position:0%\nHi\n\n01:00:00.000 --> 01:00:01.000\nLater\n'
  it('shifts times, keeps header, notes, ids and cue settings, and the short mm:ss style', () => {
    const r = retimeText(VTT, 'vtt', t(2000))
    expect(r.cues).toBe(2)
    expect(r.text).toBe('WEBVTT\n\nNOTE a comment 00:00:01.000 --> 00:00:02.000\n\nintro\n00:03.000 --> 00:04.500 align:start position:0%\nHi\n\n01:00:02.000 --> 01:00:03.000\nLater\n')
  })
  it('switches to hours when the short style would overflow, drops and clamps like SRT', () => {
    expect(retimeText('WEBVTT\n\n59:30.000 --> 59:40.000\nA\n', 'vtt', t(60_000)).text).toContain('01:00:30.000 --> 01:00:40.000')
    const r = retimeText(VTT, 'vtt', t(-1000)) // cue "intro" starts at 1 s: clamped to 0, not dropped
    expect(r.dropped).toBe(0)
    expect(r.text).toContain('00:00.000 --> 00:01.500 align:start position:0%')
    expect(retimeText(VTT, 'vtt', t(-2500)).dropped).toBe(1) // ends exactly at 0: dropped
    const d = retimeText(VTT, 'vtt', t(-3000))
    expect(d.dropped).toBe(1) // "intro" cue ended at 2.5 s
    expect(d.text).not.toContain('intro')
    expect(d.text).not.toContain('Hi')
    expect(d.text).toContain('Later')
    expect(d.text.startsWith('WEBVTT\n\nNOTE')).toBe(true)
  })
})

describe('ASS / SSA', () => {
  const ASS = '\ufeff[Script Info]\r\nTitle: Test, with commas\r\n\r\n[V4+ Styles]\r\nFormat: Name, Fontname, Fontsize\r\nStyle: Default,Arial,20\r\n\r\n[Events]\r\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r\nDialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,Hello, {\\i1}world{\\i0}\\Nline two\r\nComment: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,not a cue\r\nDialogue: 1,1:00:00.00,1:00:01.01,Default,Bob,0,0,0,,Later\r\n'
  it('changes only Dialogue start/end (centiseconds); header, styles, comments and text are untouched', () => {
    const r = retimeText(ASS, 'ass', t(1500))
    expect(r.cues).toBe(2)
    expect(r.text).toBe(ASS
      .replace('0:00:01.00,0:00:03.50', '0:00:02.50,0:00:05.00')
      .replace('1:00:00.00,1:00:01.01', '1:00:01.50,1:00:02.51'))
    // Comment lines keep their old times
    expect(r.text).toContain('Comment: 0,0:00:01.00,0:00:03.50')
  })
  it('rounds to centiseconds', () => {
    const r = retimeText('[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.00,0:00:02.00,D,x\n', 'ass', t(4))
    expect(r.text).toContain('0:00:01.00,0:00:02.00') // 4 ms rounds away
    expect(retimeText('[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.00,0:00:02.00,D,x\n', 'ass', t(5)).text).toContain('0:00:01.01,0:00:02.01')
  })
  it('works for SSA-style formats with other column orders, and a missing Format line', () => {
    const ssa = '[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:05.00,0:00:06.00,Default,,0,0,0,,Hi, there\n'
    expect(retimeText(ssa, 'ass', t(1000)).text).toContain('Marked=0,0:00:06.00,0:00:07.00,Default,,0,0,0,,Hi, there')
    const noFormat = '[Events]\nDialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,Text\n'
    expect(retimeText(noFormat, 'ass', t(1000)).text).toContain('0:00:06.00,0:00:07.00')
  })
  it('clamps negative starts and drops cues that end at or before 0', () => {
    const r = retimeText(ASS, 'ass', t(-2000))
    expect(r.dropped).toBe(0)
    expect(r.text).toContain('Dialogue: 0,0:00:00.00,0:00:01.50,Default')
    const d = retimeText(ASS, 'ass', t(-3500))
    expect(d.dropped).toBe(1)
    expect(d.text).not.toContain('Hello')
    expect(d.text).toContain('Comment: 0') // comments are never removed
    expect(d.text).toContain('Later')
  })
  it('speed factor applies', () => {
    expect(retimeText(ASS, 'ass', t(0, 25 / 24)).text).toContain('0:00:01.04,0:00:03.65')
  })
  it('zero change is byte-identical, including the BOM and CRLF', () => {
    expect(retimeText(ASS, 'ass', NO_TIMING).text).toBe(ASS)
  })
})

describe('preview', () => {
  it('lists the first cues with old and new times and text', () => {
    const old = SRT.replace('Hello', 'caf\ufffd')
    const rows = previewCues(old, SRT.replace('Hello', 'café'), 'srt', t(-2000), 2)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ oldStart: '0:00:01.000', newStart: '0:00:00.000', newEnd: '0:00:01.500', oldText: 'caf\ufffd', newText: 'café', removed: false })
    expect(rows[1]!.newText).toBe('Second / line')
    expect(previewCues(SRT, SRT, 'srt', t(-3500), 1)[0]!.removed).toBe(true)
  })
  it('flattens ASS tags and breaks', () => {
    const cues = parseCues('[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.00,0:00:02.00,D,{\\an8}Up\\Nthere\n', 'ass')
    expect(cues).toEqual([{ startMs: 1000, endMs: 2000, text: 'Up / there' }])
  })
})
