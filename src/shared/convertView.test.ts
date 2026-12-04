import { describe, expect, it } from 'vitest'
import { FORMATS, FORMAT_IDS, type BuildCapabilities, type FormatId } from './formats'
import { advancedVisibility, convertRows, formatChoices, pickFormat, planLine, rowsToRun, runSummary, sizeEstimate, startHint, type RowSettings } from './convertView'
import { planConversion } from './planner'
import type { MediaInfo } from './types'

const mk = (path: string, o: { v?: string; a?: string[]; subs?: string[]; noVideo?: boolean } = {}): MediaInfo => ({
  path, container: 'matroska,webm', durationSec: 10, sizeBytes: 1, bitrate: 1,
  video: o.noVideo ? null : { codec: o.v ?? 'h264', width: 1920, height: 1080, fps: 25 },
  audio: (o.a ?? ['aac']).map((c) => ({ codec: c, language: null, channels: 2, bitrate: null })),
  subtitles: (o.subs ?? []).map((c, i) => ({ index: 10 + i, codec: c, language: null, title: null })),
  detail: {
    video: o.noVideo ? null : { pixFmt: 'yuv420p', bitDepth: 8, fieldOrder: 'progressive', colorTransfer: null },
    audio: (o.a ?? ['aac']).map((_, i) => ({ sampleRate: 48000, channelLayout: null, isDefault: i === 0 })),
    chapters: 0, attachedPics: 0, attachments: 0
  }
})
const S = (format: FormatId, over: Partial<RowSettings> = {}): RowSettings => ({ preset: 'same', format, audio: 'auto', keepSubs: true, ...over })
const run = (files: Record<string, MediaInfo | null | undefined>, s: RowSettings, edits: Record<string, boolean> = {}) => convertRows(Object.keys(files), files, edits, s)

describe('formatChoices', () => {
  it('lists every format once, Common first (MP4, MKV, WebM), then Other in table order', () => {
    const c = formatChoices('same')
    expect(c.map((x) => x.id)).toEqual(['mp4', 'mkv', 'webm', 'mov', 'avi', 'wmv', 'flv', 'mpeg', 'ts', 'ogv', '3gp'])
    expect(c.filter((x) => x.group === 'common').map((x) => x.id)).toEqual(['mp4', 'mkv', 'webm'])
    expect(new Set(c.map((x) => x.id)).size).toBe(FORMAT_IDS.length)
    for (const x of c) expect(x.hint.length).toBeGreaterThan(10)
  })
  it('Same quality enables everything', () => { expect(formatChoices('same').every((x) => !x.disabled && x.reason === null)).toBe(true) })
  it('Smaller file (H.265) only enables the formats that hold H.265, the others say why', () => {
    const c = formatChoices('smaller')
    expect(c.filter((x) => !x.disabled).map((x) => x.id)).toEqual(['mp4', 'mkv', 'mov', 'ts'])
    const avi = c.find((x) => x.id === 'avi')!
    expect(avi.disabled).toBe(true)
    expect(avi.reason).toBe('AVI cannot hold H.265 video. Choose Same quality for this format.')
  })
  it('a format this installation cannot make is disabled with a plain reason that names no component', () => {
    const caps: BuildCapabilities = { encoders: new Set(['libx264', 'aac', 'libvpx-vp9', 'libopus']), muxers: new Set(['mp4', 'matroska', 'webm']) }
    const c = formatChoices('same', caps)
    expect(c.filter((x) => !x.disabled).map((x) => x.id)).toEqual(['mp4', 'mkv', 'webm'])
    const ogv = c.find((x) => x.id === 'ogv')!
    expect(ogv.disabled).toBe(true)
    expect(ogv.reason).toBe('OGV is not available: this installation is missing a component it needs.')
    expect(ogv.reason).not.toMatch(/ffmpeg|libtheora|libvorbis/i)
  })
})

describe('pickFormat', () => {
  it('keeps an allowed format', () => { expect(pickFormat('mov', 'smaller')).toBe('mov'); expect(pickFormat('avi', 'same')).toBe('avi') })
  it('falls back to MKV when the goal rules the format out (the old WebM -> MKV rule, now for every format)', () => {
    expect(pickFormat('webm', 'smaller')).toBe('mkv'); expect(pickFormat('avi', 'smaller')).toBe('mkv')
  })
  it('falls back to the first allowed format when MKV is unavailable too', () => {
    const caps: BuildCapabilities = { encoders: new Set(['libx264', 'aac']), muxers: new Set(['mp4']) }
    expect(pickFormat('avi', 'same', caps)).toBe('mp4')
  })
})

describe('convertRows and the run', () => {
  const files = { 'a.mkv': mk('a.mkv'), 'b.mkv': mk('b.mkv', { v: 'hevc', a: ['ac3'] }), 'c.mkv': mk('c.mkv', { v: 'vc1', a: ['wmav2'] }) }
  it('plans every file against the chosen format: copies what fits, re-encodes only what does not', () => {
    const rows = run(files, S('mp4'))
    expect(rows.map((r) => r.plan!.speed)).toEqual(['fast', 'fast', 'slow'])
    expect(rows.every((r) => !r.skip && !r.blocked)).toBe(true)
    expect(runSummary(rows)).toBe('3 files: 2 fast, 1 re-encoded')
  })
  it('the plan in the list is the plan the builder uses (same function, same inputs)', () => {
    const rows = run(files, S('avi'))
    for (const r of rows) expect(r.plan).toEqual(planConversion(r.info!, 'avi', { preset: 'same', audio: 'auto', keepSubs: true }))
  })
  it('a file already in the target format is offered as skipped and the skip can be overridden', () => {
    const rows = run({ 'a.mp4': mk('a.mp4') }, S('mp4'))
    expect(rows[0]!.reason).toBe('Already in this format'); expect(rows[0]!.skip).toBe(true)
    expect(runSummary(rows)).toBe('1 skipped')
    const forced = run({ 'a.mp4': mk('a.mp4') }, S('mp4'), { 'a.mp4': false })
    expect(forced[0]!.skip).toBe(false); expect(rowsToRun(forced)).toHaveLength(1)
  })
  it('the audio setting changes the skip decision (converted audio means there is work to do)', () => {
    expect(run({ 'a.mp4': mk('a.mp4') }, S('mp4', { audio: 'aac' }))[0]!.skip).toBe(false)
  })
  it('H.265 sources are skipped for the Smaller goal', () => {
    const rows = run({ 'h.mkv': mk('h.mkv', { v: 'hevc' }) }, S('mkv', { preset: 'smaller' }))
    expect(rows[0]!.reason).toBe('Already H.265'); expect(rows[0]!.skip).toBe(true)
  })
  it('a file with no video is blocked, left out of the run and counted, while the others carry on', () => {
    const rows = run({ 'a.mkv': mk('a.mkv'), 'n.mkv': mk('n.mkv', { noVideo: true }) }, S('mp4'))
    expect(rows[1]!.blocked).toBe(true); expect(rows[1]!.plan!.error).toMatch(/no video/)
    expect(rowsToRun(rows).map((r) => r.path)).toEqual(['a.mkv'])
    expect(runSummary(rows)).toBe('1 file: 1 fast, 0 re-encoded · 1 cannot be converted')
  })
  it('a format missing from this installation blocks every file with a plain error', () => {
    const caps: BuildCapabilities = { encoders: new Set(['libx264', 'aac']), muxers: new Set(['mp4']) }
    const rows = run(files, S('ogv', { build: caps }))
    expect(rows.every((r) => r.blocked)).toBe(true)
    expect(rows[0]!.plan!.error).toMatch(/not available/)
  })
  it('files still being read or unreadable do not get a plan, and are named in the summary', () => {
    const rows = run({ 'a.mkv': mk('a.mkv'), 'r.mkv': undefined, 'x.mkv': null }, S('mp4'))
    expect(rows[1]!.plan).toBeNull(); expect(rows[2]!.plan).toBeNull()
    expect(runSummary(rows)).toBe('1 file: 1 fast, 0 re-encoded · 1 could not be read · 1 still being read')
  })
  it('nothing to run says so', () => { expect(runSummary([])).toBe('No files will be processed') })
})

describe('startHint explains every disabled Start', () => {
  const base = { outputDir: 'C:\\out', format: 'mp4' as FormatId, preset: 'same' as const }
  const one = (path = 'a.mkv') => run({ [path]: mk(path) }, S('mp4'))
  it('no files', () => { expect(startHint({ ...base, rows: [] })).toBe('Add some videos first.') })
  it('no output folder', () => { expect(startHint({ ...base, rows: one(), outputDir: '' })).toBe('Choose an output folder first.') })
  it('everything skipped', () => { expect(startHint({ ...base, rows: run({ 'a.mp4': mk('a.mp4') }, S('mp4')) })).toMatch(/^Every file is being skipped/) })
  it('every file blocked: gives the plan\'s own sentence', () => {
    const rows = run({ 'n.mkv': mk('n.mkv', { noVideo: true }) }, S('mp4'))
    expect(startHint({ ...base, rows })).toBe('No file can be converted with these settings. This file has no video, so there is nothing to convert.')
  })
  it('a format this installation cannot make', () => {
    const caps: BuildCapabilities = { encoders: new Set(['libx264', 'aac']), muxers: new Set(['mp4']) }
    expect(startHint({ ...base, format: 'ogv', rows: one(), caps })).toBe('OGV is not available: this installation is missing a component it needs.')
  })
  it('a goal that cannot use the format', () => {
    expect(startHint({ ...base, format: 'avi', preset: 'smaller', rows: one() })).toMatch(/^AVI cannot hold H\.265/)
  })
  it('null when Start works', () => { expect(startHint({ ...base, rows: one() })).toBeNull() })
})

describe('planLine', () => {
  it('fast', () => {
    const l = planLine(planConversion(mk('a.mkv'), 'mp4', { preset: 'same', audio: 'auto', keepSubs: true }))
    expect(l).toEqual({ kind: 'fast', head: 'Fast', text: 'no re-encoding', notes: [] })
  })
  it('slow names what is re-encoded, in media names only', () => {
    const l = planLine(planConversion(mk('a.mkv', { v: 'hevc', a: ['dts'] }), 'avi', { preset: 'same', audio: 'auto', keepSubs: true }))
    expect(l.kind).toBe('slow'); expect(l.head).toBe('Slower'); expect(l.text).toBe('re-encodes video to MPEG-4 and audio to MP3')
  })
  it('carries the planner\'s warnings (subtitles that are left out name the count)', () => {
    const l = planLine(planConversion(mk('a.mkv', { subs: ['subrip', 'hdmv_pgs_subtitle'] }), 'avi', { preset: 'same', audio: 'auto', keepSubs: true }))
    expect(l.notes.some((n) => n.includes('2 subtitle tracks were left out') && n.includes('Choose MKV to keep them.'))).toBe(true)
  })
  it('an error plan is a plain line', () => {
    const l = planLine(planConversion(mk('n.mkv', { noVideo: true }), 'mp4', { preset: 'same', audio: 'auto', keepSubs: true }))
    expect(l.kind).toBe('error'); expect(l.head).toBe('Not possible')
  })
  it('never names the engine or its internals', () => {
    const bad = /ffmpeg|ffprobe|libx26|libvpx|libopus|libmp3lame|stream copy|remux|mux|demux/i
    for (const t of FORMAT_IDS) for (const v of ['h264', 'hevc', 'vp9', 'mpeg2video', 'vc1']) {
      const l = planLine(planConversion(mk('a.mkv', { v, a: ['dts', 'ac3'], subs: ['ass', 'hdmv_pgs_subtitle'] }), t, { preset: 'same', audio: 'auto', keepSubs: true }))
      expect(`${l.head} ${l.text} ${l.notes.join(' ')}`).not.toMatch(bad)
    }
  })
})

describe('advancedVisibility shows only the options that apply', () => {
  it('nothing is re-encoded: no quality, speed or audio bitrate options', () => {
    const v = advancedVisibility(run({ 'a.mkv': mk('a.mkv') }, S('mp4')), 'mp4', 'same')
    expect(v.videoQuality).toBe(false); expect(v.speed).toBe(false); expect(v.audioBitrate).toBe(false)
  })
  it('re-encoding to H.264 shows quality and speed', () => {
    const v = advancedVisibility(run({ 'a.mkv': mk('a.mkv', { v: 'vc1' }) }, S('mp4')), 'mp4', 'same')
    expect(v.videoQuality).toBe(true); expect(v.speed).toBe(true); expect(v.audioBitrate).toBe(false)
  })
  it('legacy encoders (AVI/MPEG-4) have no speed choice but keep quality', () => {
    const v = advancedVisibility(run({ 'a.mkv': mk('a.mkv', { v: 'hevc', a: ['dts'] }) }, S('avi')), 'avi', 'same')
    expect(v.videoQuality).toBe(true); expect(v.speed).toBe(false); expect(v.audioBitrate).toBe(true)
  })
  it('VP9 has a speed choice', () => { expect(advancedVisibility(run({ 'a.mkv': mk('a.mkv') }, S('webm')), 'webm', 'same').speed).toBe(true) })
  it('Smaller file always shows quality and speed (H.265)', () => {
    const v = advancedVisibility(run({ 'a.mkv': mk('a.mkv') }, S('mkv', { preset: 'smaller' })), 'mkv', 'smaller')
    expect(v.videoQuality).toBe(true); expect(v.speed).toBe(true)
  })
  it('with no files yet it assumes the usual re-encode for the format so the panel is not empty', () => {
    expect(advancedVisibility([], 'avi', 'same')).toMatchObject({ videoQuality: true, speed: false, audioBitrate: true })
    expect(advancedVisibility([], 'mkv', 'smaller')).toMatchObject({ videoQuality: true, speed: true })
  })
  it('the subtitle option exists only where the format can hold subtitles', () => {
    for (const id of FORMAT_IDS) expect(advancedVisibility([], id, 'same').subtitles).toBe(FORMATS[id].subtitles.kind !== 'none')
  })
  it('audio labels name the codec the format really uses', () => {
    expect(advancedVisibility([], 'mp4', 'same')).toMatchObject({ audioAutoLabel: 'Keep when compatible, otherwise AAC', audioAllLabel: 'Convert to AAC' })
    expect(advancedVisibility([], 'webm', 'same')).toMatchObject({ audioAutoLabel: 'Keep when compatible, otherwise Opus', audioAllLabel: 'Convert to Opus' })
    expect(advancedVisibility([], 'avi', 'same')).toMatchObject({ audioAutoLabel: 'Keep when compatible, otherwise MP3', audioAllLabel: 'Convert to MP3' })
    expect(advancedVisibility([], 'wmv', 'same').audioAllLabel).toBe('Convert to WMA')
  })
})

describe('resolution in the file list', () => {
  it('a resized file is work to do and shows the resize in its line', () => {
    const files = { 'C:\\v\\a.mp4': mk('C:\\v\\a.mp4') }
    const keep = run(files, S('mp4'))[0]!, small = run(files, S('mp4', { maxHeight: 720 }))[0]!
    expect(planLine(keep.plan!).kind).toBe('fast')
    expect(planLine(small.plan!)).toMatchObject({ kind: 'slow', head: 'Slower', text: 're-encodes video to H.264, resized to 720p' })
    expect(keep.reason).toBe('Already in this format'); expect(small.reason).toBeNull(); expect(small.skip).toBe(false)
  })
  it('an H.265 file is not offered for skipping when Smaller file will also shrink it', () => {
    const files = { 'a.mkv': mk('a.mkv', { v: 'hevc' }) }
    expect(run(files, S('mkv', { preset: 'smaller' }))[0]!.reason).toBe('Already H.265')
    expect(run(files, S('mkv', { preset: 'smaller', maxHeight: 720 }))[0]!.reason).toBeNull()
  })
  it('the Resolution control is offered for every format that can hold video', () => {
    for (const id of FORMAT_IDS) expect(advancedVisibility([], id, 'same').resolution, id).toBe(true)
  })
})

describe('Target file size in the file list', () => {
  // 100 s, 500 MB, one 128 kbit/s AAC track. 25 MB over 100 s leaves about 1.76 Mbit/s for the video.
  const clip = (path: string, o: Parameters<typeof mk>[1] & { dur?: number | null; bytes?: number | null } = {}): MediaInfo => ({
    ...mk(path, o), durationSec: o.dur === undefined ? 100 : o.dur, sizeBytes: o.bytes === undefined ? 500_000_000 : o.bytes,
    audio: (o.a ?? ['aac']).map((c) => ({ codec: c, language: null, channels: 2, bitrate: 128_000 }))
  })
  const size = (format: FormatId, targetMB: number, over: Partial<RowSettings> = {}): RowSettings => S(format, { preset: 'smaller', rateMode: 'size', targetMB, audioKbps: 192, ...over })
  const one = (m: MediaInfo, s: RowSettings, edits: Record<string, boolean> = {}) => run({ [m.path]: m }, s, edits)[0]!

  it('a normal file has a bitrate, no note, and goes to the queue', () => {
    const r = one(clip('a.mkv'), size('mkv', 25))
    expect(r.size).toMatchObject({ kind: 'ok', videoKbps: 1764 }); expect(r.sizeNote).toBeNull(); expect(r.blocked).toBe(false); expect(r.blockReason).toBeNull()
    expect(rowsToRun([r])).toHaveLength(1)
  })
  it('outside size mode rows carry no size information', () => {
    for (const rateMode of ['crf', 'bitrate'] as const) { const r = one(clip('a.mkv'), size('mkv', 25, { rateMode })); expect(r.size).toBeNull(); expect(r.sizeNote).toBeNull() }
    expect(one(clip('a.mkv'), S('mkv', { preset: 'smaller' })).size).toBeNull() // settings from before this option existed
  })
  it('file already at or under the target: skipped, with the reason, and the person can untick it', () => {
    const small = clip('a.mkv', { bytes: 20_000_000 })
    const r = one(small, size('mkv', 25))
    expect(r).toMatchObject({ reason: 'Already under 25 MB', skip: true }); expect(rowsToRun([r])).toHaveLength(0)
    const unticked = one(small, size('mkv', 25), { 'a.mkv': false })
    expect(unticked.skip).toBe(false); expect(rowsToRun([unticked])).toHaveLength(1)
    expect(one(clip('a.mkv', { bytes: 25_000_000 }), size('mkv', 25)).reason).toBe('Already under 25 MB')
  })
  it('the skip reason follows the wanted size', () => {
    expect(one(clip('a.mkv', { bytes: 30_000_000 }), size('mkv', 25)).reason).toBeNull()
    expect(one(clip('a.mkv', { bytes: 30_000_000 }), size('mkv', 50)).reason).toBe('Already under 50 MB')
  })
  it('too small a target for the length: a warning with the size to expect, and the file still runs', () => {
    const r = one(clip('a.mkv', { dur: 7200 }), size('mkv', 8))
    expect(r.size?.kind).toBe('too-small'); expect(r.sizeNote).toEqual({ kind: 'warn', text: 'Too long for 8 MB at a watchable quality. The result will be about 302.4 MB.' })
    expect(r.blocked).toBe(false); expect(rowsToRun([r])).toHaveLength(1)
  })
  it('a file that is only copied is not affected, and the row says so', () => {
    const r = one(clip('a.mkv', { dur: null, bytes: 999_000_000 }), size('mp4', 25, { preset: 'same' })) // MKV to MP4, H.264 copied; length unknown does not matter
    expect(r.size).toEqual({ kind: 'not-applicable' }); expect(r.sizeNote).toEqual({ kind: 'info', text: 'This file is only copied, so the target size does not apply to it.' })
    expect(r.blocked).toBe(false); expect(r.skip).toBe(false); expect(rowsToRun([r])).toHaveLength(1)
  })
  it('unknown length: the row is blocked from size mode, in plain words', () => {
    const r = one(clip('a.mkv', { dur: null }), size('mkv', 25))
    expect(r.sizeNote).toEqual({ kind: 'block', text: 'Cannot work out a bitrate because the length is unknown.' })
    expect(r.blocked).toBe(true); expect(r.blockReason).toBe('Cannot work out a bitrate because the length is unknown.'); expect(rowsToRun([r])).toHaveLength(0)
  })
  it('unknown length is only a problem in size mode', () => {
    expect(one(clip('a.mkv', { dur: null }), size('mkv', 25, { rateMode: 'bitrate' })).blocked).toBe(false)
  })
  it('a blocked row counts as "cannot be converted" and explains why Start is off', () => {
    const rows = run({ 'a.mkv': clip('a.mkv', { dur: null }) }, size('mkv', 25))
    expect(runSummary(rows)).toBe('1 cannot be converted')
    expect(startHint({ rows, outputDir: 'o', format: 'mkv', preset: 'smaller' })).toBe('No file can be converted with these settings. Cannot work out a bitrate because the length is unknown.')
  })
  it('one blocked file does not stop the others', () => {
    const rows = run({ 'a.mkv': clip('a.mkv', { dur: null }), 'b.mkv': clip('b.mkv') }, size('mkv', 25))
    expect(rowsToRun(rows).map((r) => r.path)).toEqual(['b.mkv']); expect(startHint({ rows, outputDir: 'o', format: 'mkv', preset: 'smaller' })).toBeNull()
    expect(runSummary(rows)).toBe('1 file: 0 fast, 1 re-encoded · 1 cannot be converted')
  })
  it('a format problem still reads as before', () => {
    expect(one(clip('a.mkv', { noVideo: true }), size('mkv', 25)).blockReason).toBe('This file has no video, so there is nothing to convert.')
  })
  it('the batch estimate adds up the same per-file sums the jobs use', () => {
    const rows = run({ 'a.mkv': clip('a.mkv'), 'b.mkv': clip('b.mkv', { dur: 200 }), 'c.mkv': clip('c.mkv', { bytes: 1_000_000 }) }, size('mkv', 25))
    const est = sizeEstimate(rows)!
    expect(est.files).toBe(2) // c is skipped (already under 25 MB)
    const bytes = (path: string) => { const r = rows.find((x) => x.path === path)!.size; return r && 'estimatedBytes' in r ? r.estimatedBytes : 0 }
    expect(est.bytes).toBe(bytes('a.mkv') + bytes('b.mkv'))
    expect(bytes('a.mkv')).toBeCloseTo(23_750_000, -4) // 25 MB less the 5% safety margin
  })
  it('no estimate when nothing is aimed at a size', () => {
    expect(sizeEstimate(run({ 'a.mkv': clip('a.mkv') }, S('mkv', { preset: 'smaller' })))).toBeNull()
    expect(sizeEstimate(run({ 'a.mkv': clip('a.mkv', { dur: null }) }, size('mkv', 25)))).toBeNull()
  })
  it('an H.265 file over the target is offered for work, not skipped', () => {
    expect(one(clip('a.mkv', { v: 'hevc' }), size('mkv', 25)).reason).toBeNull()
  })
})
