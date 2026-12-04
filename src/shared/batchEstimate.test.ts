import { describe, expect, it } from 'vitest'
import { estimateBytes } from './bitrate'
import { convertRows, type RowSettings } from './convertView'
import {
  NO_SAMPLE_FILE_MESSAGE, ROUGH_NOTE, describeEstimate, estimateBatch, estimateKey, isVeryMixed, pickRepresentative, sampleRatio, willReencode
} from './batchEstimate'
import type { ConvertOptions, MediaInfo } from './types'

const MB = 1024 * 1024
/** A readable 1080p video. `mbps` sets the size from the length, so bitrates are easy to control. */
const mk = (path: string, o: { sec?: number | null; mbps?: number; size?: number | null; v?: string; noVideo?: boolean } = {}): MediaInfo => {
  const sec = o.sec === undefined ? 60 : o.sec
  const size = o.size !== undefined ? o.size : sec === null ? 100 * MB : Math.round(((o.mbps ?? 8) * 1_000_000 * sec) / 8)
  return {
    path, container: 'matroska,webm', durationSec: sec, sizeBytes: size, bitrate: null,
    video: o.noVideo ? null : { codec: o.v ?? 'h264', width: 1920, height: 1080, fps: 25 },
    audio: [{ codec: 'aac', language: null, channels: 2, bitrate: null }], subtitles: [],
    detail: { video: o.noVideo ? null : { pixFmt: 'yuv420p', bitDepth: 8, fieldOrder: 'progressive', colorTransfer: null }, audio: [{ sampleRate: 48000, channelLayout: null, isDefault: true }], chapters: 0, attachedPics: 0, attachments: 0 }
  }
}
/** Smaller file (H.265) into MKV: every readable video with a picture is re-encoded. */
const SMALL: RowSettings = { preset: 'smaller', format: 'mkv', audio: 'auto', keepSubs: true }
const rowsOf = (files: Record<string, MediaInfo | null | undefined>, s: RowSettings = SMALL, edits: Record<string, boolean> = {}) => convertRows(Object.keys(files), files, edits, s)
const paths = (rows: ReturnType<typeof rowsOf>) => rows.map((r) => r.path)

describe('willReencode', () => {
  it('is true for a readable video that the plan re-encodes', () => { expect(willReencode(rowsOf({ 'a.mkv': mk('a.mkv') })[0]!)).toBe(true) })
  it('is false when skipped, unreadable, still being read, or only copied', () => {
    expect(willReencode(rowsOf({ 'a.mkv': mk('a.mkv') }, SMALL, { 'a.mkv': true })[0]!)).toBe(false)
    expect(willReencode(rowsOf({ 'a.mkv': null })[0]!)).toBe(false)
    expect(willReencode(rowsOf({ 'a.mkv': undefined })[0]!)).toBe(false)
    expect(willReencode(rowsOf({ 'a.mkv': mk('a.mkv') }, { ...SMALL, preset: 'same' })[0]!)).toBe(false) // MKV to MKV: copied
  })
})

describe('pickRepresentative', () => {
  it('returns null when nothing qualifies: too short, size unknown, length unknown, copied, skipped', () => {
    expect(pickRepresentative([])).toBeNull()
    expect(pickRepresentative(rowsOf({ 'short.mkv': mk('short.mkv', { sec: 29.9 }) }))).toBeNull()
    expect(pickRepresentative(rowsOf({ 'nosize.mkv': mk('nosize.mkv', { size: null }) }))).toBeNull()
    expect(pickRepresentative(rowsOf({ 'nolen.mkv': mk('nolen.mkv', { sec: null }) }))).toBeNull()
    expect(pickRepresentative(rowsOf({ 'a.mkv': mk('a.mkv') }, { ...SMALL, preset: 'same' }))).toBeNull()
    expect(pickRepresentative(rowsOf({ 'a.mkv': mk('a.mkv') }, SMALL, { 'a.mkv': true }))).toBeNull()
  })
  it('accepts exactly 30 seconds', () => { expect(pickRepresentative(rowsOf({ 'a.mkv': mk('a.mkv', { sec: 30 }) }))?.path).toBe('a.mkv') })
  it('takes the one closest to the median bitrate (odd count)', () => {
    const rows = rowsOf({ 'low.mkv': mk('low.mkv', { mbps: 2 }), 'mid.mkv': mk('mid.mkv', { mbps: 6 }), 'high.mkv': mk('high.mkv', { mbps: 20 }) })
    expect(pickRepresentative(rows)?.path).toBe('mid.mkv')
  })
  it('uses the mean of the two middle bitrates as the median (even count)', () => {
    // 2, 4, 10, 40 -> median 7: 4 is 3 away, 10 is 3 away (tie), so the longer one wins; make 10 longer.
    const rows = rowsOf({ 'a.mkv': mk('a.mkv', { mbps: 2 }), 'b.mkv': mk('b.mkv', { mbps: 4, sec: 60 }), 'c.mkv': mk('c.mkv', { mbps: 10, sec: 90 }), 'd.mkv': mk('d.mkv', { mbps: 40 }) })
    expect(pickRepresentative(rows)?.path).toBe('c.mkv')
  })
  it('breaks an exact tie in favour of the longer file, then the earlier one', () => {
    const same = rowsOf({ 'short.mkv': mk('short.mkv', { mbps: 5, sec: 40 }), 'long.mkv': mk('long.mkv', { mbps: 5, sec: 400 }) })
    expect(pickRepresentative(same)?.path).toBe('long.mkv')
    const equal = rowsOf({ 'first.mkv': mk('first.mkv', { mbps: 5, sec: 60 }), 'second.mkv': mk('second.mkv', { mbps: 5, sec: 60 }) })
    expect(pickRepresentative(equal)?.path).toBe('first.mkv')
  })
  it('ignores files that would not be re-encoded even when they sit closest to the median', () => {
    const rows = rowsOf({ 'skipme.mkv': mk('skipme.mkv', { mbps: 6 }), 'a.mkv': mk('a.mkv', { mbps: 2 }), 'b.mkv': mk('b.mkv', { mbps: 12 }) }, SMALL, { 'skipme.mkv': true })
    expect(['a.mkv', 'b.mkv']).toContain(pickRepresentative(rows)?.path)
  })
  it('does not use the short files of a mixed batch', () => {
    const rows = rowsOf({ 'clip.mkv': mk('clip.mkv', { sec: 10, mbps: 6 }), 'ep1.mkv': mk('ep1.mkv', { mbps: 2 }), 'ep2.mkv': mk('ep2.mkv', { mbps: 20 }) })
    expect(pickRepresentative(rows)?.path).not.toBe('clip.mkv')
  })
})

describe('sampleRatio', () => {
  it('is estimated size over original size', () => { expect(sampleRatio({ estimatedBytes: 30, originalBytes: 100 })).toBeCloseTo(0.3) })
  it('is null when the original size is unknown or the numbers are not usable', () => {
    expect(sampleRatio({ estimatedBytes: 30, originalBytes: 0 })).toBeNull()
    expect(sampleRatio({ estimatedBytes: NaN, originalBytes: 100 })).toBeNull()
    expect(sampleRatio({ estimatedBytes: -1, originalBytes: 100 })).toBeNull()
  })
  it('is above 1 when the result would be bigger', () => { expect(sampleRatio({ estimatedBytes: 120, originalBytes: 100 })).toBeCloseTo(1.2) })
})

describe('estimateBatch: Quality (CRF) mode', () => {
  const files = { 'a.mkv': mk('a.mkv', { sec: 100, size: 1000 }), 'b.mkv': mk('b.mkv', { sec: 100, size: 3000 }) }
  it('applies the ratio to every re-encoded file', () => {
    const e = estimateBatch({ rows: rowsOf(files), ratio: 0.4, mode: 'crf', basedOn: 'a.mkv' })!
    expect(e).toMatchObject({ beforeBytes: 4000, afterBytes: 1600, savedBytes: 2400, filesCovered: 2, filesCopied: 0, filesSkipped: 0, basedOn: 'a.mkv', mode: 'crf' })
    expect(e.percent).toBeCloseTo(60)
  })
  it('counts a file that Same quality would skip (nothing to do) as skipped, unchanged', () => {
    const e = estimateBatch({ rows: rowsOf({ 'a.mkv': mk('a.mkv', { size: 1000 }) }, { ...SMALL, preset: 'same' }), ratio: null, mode: 'crf' })!
    expect(e).toMatchObject({ filesSkipped: 1, filesCopied: 0, afterBytes: 1000 })
  })
  it('counts skipped and unconvertible files at their current size', () => {
    const rows = rowsOf({ ...files, 'c.mkv': mk('c.mkv', { sec: 100, size: 500 }) }, SMALL, { 'c.mkv': true })
    const e = estimateBatch({ rows, ratio: 0.5, mode: 'crf' })!
    expect(e).toMatchObject({ beforeBytes: 4500, afterBytes: 2000 + 500, filesCovered: 2, filesSkipped: 1 })
  })
  it('counts files that are only copied at their current size', () => {
    const rows = rowsOf({ 'a.mkv': mk('a.mkv', { size: 1000 }) }, { ...SMALL, preset: 'same', format: 'mp4' }) // H.264 + AAC fit MP4: copied, not skipped
    expect(rows[0]!.skip).toBe(false)
    const e = estimateBatch({ rows, ratio: null, mode: 'crf' })!
    expect(e).toMatchObject({ beforeBytes: 1000, afterBytes: 1000, savedBytes: 0, percent: 0, filesCovered: 0, filesCopied: 1 }) // nothing to test, so no ratio is needed
  })
  it('is null while files need a test and there is no ratio yet', () => { expect(estimateBatch({ rows: rowsOf(files), ratio: null, mode: 'crf' })).toBeNull() })
  it('goes negative when the test says the result is bigger', () => {
    const e = estimateBatch({ rows: rowsOf(files), ratio: 1.12, mode: 'crf' })!
    expect(e.savedBytes).toBe(4000 - 4480); expect(e.percent).toBeCloseTo(-12)
  })
  it('does not count unreadable or still-unread files, and says so', () => {
    const e = estimateBatch({ rows: rowsOf({ ...files, 'bad.mkv': null, 'wait.mkv': undefined }), ratio: 0.5, mode: 'crf' })!
    expect(e.filesUnknown).toBe(2); expect(e.beforeBytes).toBe(4000)
  })
  it('keeps a file with an unknown size out of the sums but at zero, and flags it', () => {
    const e = estimateBatch({ rows: rowsOf({ ...files, 'x.mkv': mk('x.mkv', { size: null }) }), ratio: 0.5, mode: 'crf' })!
    expect(e).toMatchObject({ beforeBytes: 4000, afterBytes: 2000, filesUnknown: 1 })
  })
  it('handles an empty list', () => { expect(estimateBatch({ rows: [], ratio: null, mode: 'crf' })).toMatchObject({ beforeBytes: 0, afterBytes: 0, percent: 0, filesCovered: 0 }) })
})

describe('estimateBatch: Bitrate mode (no test needed)', () => {
  it('uses the plain sum for each re-encoded file and needs no ratio', () => {
    const rows = rowsOf({ 'a.mkv': mk('a.mkv', { sec: 600, size: 900 * MB }), 'b.mkv': mk('b.mkv', { sec: 300, size: 500 * MB }) }, { ...SMALL })
    const e = estimateBatch({ rows, ratio: null, mode: 'bitrate', videoKbps: 2500, audioKbps: 192 })!
    expect(e.afterBytes).toBe(estimateBytes(600, 2500, 192) + estimateBytes(300, 2500, 192))
    expect(e).toMatchObject({ beforeBytes: 1400 * MB, filesCovered: 2, basedOn: null, rough: false })
  })
  it('counts a file whose length is unknown as unchanged and flags it', () => {
    const e = estimateBatch({ rows: rowsOf({ 'a.mkv': mk('a.mkv', { sec: null, size: 1000 }) }), ratio: null, mode: 'bitrate', videoKbps: 2500, audioKbps: 192 })!
    expect(e).toMatchObject({ beforeBytes: 1000, afterBytes: 1000, filesCovered: 0, filesUnknown: 1 })
  })
})

describe('estimateBatch: Target file size mode (no test needed)', () => {
  const sizeSettings: RowSettings = { ...SMALL, rateMode: 'size', targetMB: 100, audioKbps: 128 }
  it('uses each file\'s own planned size, the same sum the job uses', () => {
    const rows = rowsOf({ 'a.mkv': mk('a.mkv', { sec: 600, size: 900 * MB }), 'b.mkv': mk('b.mkv', { sec: 1200, size: 2000 * MB }) }, sizeSettings)
    const e = estimateBatch({ rows, ratio: null, mode: 'size' })!
    const expected = rows.reduce((n, r) => n + (r.size?.kind === 'ok' || r.size?.kind === 'too-small' ? r.size.estimatedBytes : 0), 0)
    expect(e.afterBytes).toBe(expected)
    expect(e.afterBytes).toBeLessThan(2 * 100 * 1_000_000 * 1.01) // about two 100 MB files
    expect(e.afterBytes).toBeGreaterThan(2 * 100 * 1_000_000 * 0.8)
    expect(e).toMatchObject({ filesCovered: 2, rough: false })
  })
  it('counts a file that cannot be converted (length unknown) as unchanged and skipped', () => {
    const rows = rowsOf({ 'nolen.mkv': mk('nolen.mkv', { sec: null, size: 5000 }) }, sizeSettings)
    expect(rows[0]!.blocked).toBe(true)
    expect(estimateBatch({ rows, ratio: null, mode: 'size' })).toMatchObject({ beforeBytes: 5000, afterBytes: 5000, filesSkipped: 1, filesCovered: 0 })
  })
  it('leaves files that are already under the target (skipped) unchanged', () => {
    const rows = rowsOf({ 'small.mkv': mk('small.mkv', { sec: 60, size: 10 * MB }), 'big.mkv': mk('big.mkv', { sec: 600, size: 900 * MB }) }, sizeSettings)
    const e = estimateBatch({ rows, ratio: null, mode: 'size' })!
    expect(e.filesSkipped).toBe(1); expect(e.filesCovered).toBe(1)
    expect(e.afterBytes).toBeGreaterThan(10 * MB) // the skipped file stays in
  })
  it('reports a target that is too small for the length at its real (bigger) size', () => {
    const rows = rowsOf({ 'long.mkv': mk('long.mkv', { sec: 7200, size: 4000 * MB }) }, { ...sizeSettings, targetMB: 5 })
    expect(rows[0]!.size?.kind).toBe('too-small')
    const e = estimateBatch({ rows, ratio: null, mode: 'size' })!
    expect(e.afterBytes).toBe(rows[0]!.size!.kind === 'too-small' ? rows[0]!.size!.estimatedBytes : -1)
    expect(e.afterBytes).toBeGreaterThan(5_000_000)
  })
})

describe('rough', () => {
  const pair = (a: { v?: string; mbps: number }, b: { v?: string; mbps: number }) => rowsOf({ 'a.mkv': mk('a.mkv', a), 'b.mkv': mk('b.mkv', b) }).filter(willReencode)
  it('is false for similar files with one codec', () => { expect(isVeryMixed(pair({ mbps: 5 }, { mbps: 8 }))).toBe(false) })
  it('is true with more than one source codec', () => { expect(isVeryMixed(pair({ mbps: 5 }, { mbps: 5, v: 'mpeg4' }))).toBe(true) })
  it('is true when bitrates differ by more than 3x, false at exactly 3x', () => {
    expect(isVeryMixed(pair({ mbps: 2 }, { mbps: 6.5 }))).toBe(true)
    expect(isVeryMixed(pair({ mbps: 2 }, { mbps: 6 }))).toBe(false)
  })
  it('only looks at files that will be re-encoded', () => {
    const rows = rowsOf({ 'a.mkv': mk('a.mkv', { mbps: 5 }), 'b.mkv': mk('b.mkv', { mbps: 5 }), 'odd.mkv': mk('odd.mkv', { mbps: 50, v: 'mpeg4' }) }, SMALL, { 'odd.mkv': true })
    expect(estimateBatch({ rows, ratio: 0.5, mode: 'crf' })!.rough).toBe(false)
  })
  it('flags the estimate in Quality mode only (the other modes do not extrapolate)', () => {
    const rows = rowsOf({ 'a.mkv': mk('a.mkv', { mbps: 5 }), 'b.mkv': mk('b.mkv', { mbps: 5, v: 'mpeg4' }) })
    expect(estimateBatch({ rows, ratio: 0.5, mode: 'crf' })!.rough).toBe(true)
    expect(estimateBatch({ rows, ratio: null, mode: 'bitrate', videoKbps: 2500, audioKbps: 192 })!.rough).toBe(false)
  })
  it('a single file is never rough', () => { expect(isVeryMixed(pair({ mbps: 5 }, { mbps: 5 }).slice(0, 1))).toBe(false) })
})

describe('estimateKey', () => {
  const options: ConvertOptions = { preset: 'smaller', container: 'mkv', rateMode: 'crf', crf: 28, videoKbps: 2500, targetMB: 25, audioKbps: 192, speed: 'medium', audio: 'auto', keepSubs: true, maxHeight: null }
  const base = { files: ['b.mkv', 'a.mkv'], skipEdits: {}, options }
  it('does not depend on the order of the files or the skip edits', () => {
    expect(estimateKey({ ...base, files: ['a.mkv', 'b.mkv'] })).toBe(estimateKey(base))
    expect(estimateKey({ ...base, skipEdits: { 'a.mkv': true, 'b.mkv': false } })).toBe(estimateKey({ ...base, skipEdits: { 'b.mkv': false, 'a.mkv': true } }))
  })
  it('does not depend on the order of the option fields', () => { expect(estimateKey({ ...base, options: Object.fromEntries(Object.entries(options).reverse()) as unknown as ConvertOptions })).toBe(estimateKey(base)) })
  it('changes when a file is added or removed, or a skip is toggled', () => {
    expect(estimateKey({ ...base, files: ['a.mkv'] })).not.toBe(estimateKey(base))
    expect(estimateKey({ ...base, files: [...base.files, 'c.mkv'] })).not.toBe(estimateKey(base))
    expect(estimateKey({ ...base, skipEdits: { 'a.mkv': true } })).not.toBe(estimateKey(base))
  })
  it('changes when ANY option changes', () => {
    const changes: Partial<ConvertOptions>[] = [{ preset: 'same' }, { container: 'mp4' }, { rateMode: 'bitrate' }, { crf: 27 }, { videoKbps: 2600 }, { targetMB: 26 }, { audioKbps: 128 }, { speed: 'slow' }, { audio: 'copy' }, { keepSubs: false }, { maxHeight: 720 }]
    const keys = new Set([estimateKey(base), ...changes.map((c) => estimateKey({ ...base, options: { ...options, ...c } }))])
    expect(keys.size).toBe(changes.length + 1)
  })
})

describe('describeEstimate', () => {
  const rows = rowsOf({ 'Episode 04.mkv': mk('Episode 04.mkv', { sec: 100, size: 40 * 1024 * MB }), 'extra.mkv': mk('extra.mkv', { sec: 100, size: 1024 * MB }) }, SMALL, { 'extra.mkv': true })
  it('says what it is based on, what saves, and that copied or skipped files count as unchanged', () => {
    const t = describeEstimate(estimateBatch({ rows, ratio: 0.45, mode: 'crf', basedOn: 'C:\\videos\\Episode 04.mkv' })!)
    expect(t.headline).toBe('About 41.0 GB → 19.0 GB, saving about 22.0 GB (54%).')
    expect(t.notes).toEqual(['Based on a test of Episode 04.mkv.', 'Files that are only copied or skipped count as unchanged.'])
    expect(t.larger).toBe(false)
  })
  it('says plainly when the result would be bigger', () => {
    const t = describeEstimate(estimateBatch({ rows: rowsOf({ 'a.mkv': mk('a.mkv', { size: 1000 * MB }) }), ratio: 1.12, mode: 'crf', basedOn: 'a.mkv' })!)
    expect(t.headline).toBe('About 1000.0 MB → 1.1 GB. Likely to be about 12% larger.'); expect(t.larger).toBe(true)
  })
  it('says "about the same" for a change under 1%', () => {
    expect(describeEstimate(estimateBatch({ rows: rowsOf({ 'a.mkv': mk('a.mkv', { size: 1000 * MB }) }), ratio: 0.996, mode: 'crf' })!).headline).toContain('about the same size')
  })
  it('adds the rough-guess sentence', () => {
    const mixed = rowsOf({ 'a.mkv': mk('a.mkv', { mbps: 2 }), 'b.mkv': mk('b.mkv', { mbps: 20 }) })
    expect(describeEstimate(estimateBatch({ rows: mixed, ratio: 0.5, mode: 'crf' })!).notes).toContain(ROUGH_NOTE)
  })
  it('describes the plain-maths modes without mentioning a test', () => {
    const t = describeEstimate(estimateBatch({ rows: rowsOf({ 'a.mkv': mk('a.mkv', { sec: 600, size: 900 * MB }) }), ratio: null, mode: 'bitrate', videoKbps: 2500, audioKbps: 192 })!)
    expect(t.notes[0]).toMatch(/bitrates you chose/); expect(t.notes.join(' ')).not.toMatch(/test/)
  })
  it('says so when nothing would change', () => {
    expect(describeEstimate(estimateBatch({ rows: rowsOf({ 'a.mkv': mk('a.mkv') }, { ...SMALL, preset: 'same' }), ratio: null, mode: 'crf' })!).headline).toBe('No file would change size with these settings.')
  })
  it('never names the engine or encoder jargon', () => {
    const all = [NO_SAMPLE_FILE_MESSAGE, ROUGH_NOTE, ...describeEstimate(estimateBatch({ rows, ratio: 0.5, mode: 'crf' })!).notes].join(' ')
    expect(all).not.toMatch(/ffmpeg|encoder|crf/i)
  })
})
