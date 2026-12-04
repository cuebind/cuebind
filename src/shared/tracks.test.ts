import { describe, expect, it } from 'vitest'
import { canonicalLanguage, languageLabel, planTracks, summarizeTracks, trackContainer } from './tracks'
import type { MediaInfo, StreamDetail } from './types'

const S = (index: number, type: StreamDetail['type'], language: string | null, isDefault = false, codec = type === 'audio' ? 'aac' : type === 'subtitle' ? 'subrip' : 'h264'): StreamDetail =>
  ({ index, type, codec, language, title: null, isDefault })
const file = (path: string, streams: StreamDetail[]): MediaInfo => ({ path, container: 'matroska,webm', durationSec: 60, sizeBytes: 1, bitrate: 1, video: null, audio: [], subtitles: [], streams })
const base = [S(0, 'video', null), S(1, 'audio', 'jpn', true), S(2, 'audio', 'eng'), S(3, 'subtitle', 'eng', true), S(4, 'subtitle', 'spa'), S(5, 'attachment', null, false, 'ttf')]
const sel = (o: Partial<Parameters<typeof planTracks>[1]> = {}) => ({ keepAudio: ['eng'], keepSubs: ['eng'], preferredAudio: null, preferredSub: null, ...o })

describe('languages', () => {
  it('canonicalises codes, names, regions and unknowns', () => {
    expect(canonicalLanguage('en')).toBe('eng'); expect(canonicalLanguage('ENG')).toBe('eng'); expect(canonicalLanguage('fra')).toBe('fre')
    expect(canonicalLanguage('pt-BR')).toBe('por'); expect(canonicalLanguage('deu')).toBe('ger')
    for (const u of [null, undefined, '', 'und', 'zxx', 'mul']) expect(canonicalLanguage(u)).toBe('und')
    expect(canonicalLanguage('lat')).toBe('lat')
    expect(languageLabel('eng')).toBe('English'); expect(languageLabel('und')).toBe('Unknown'); expect(languageLabel('lat')).toBe('LAT')
  })
  it('summary counts files, not tracks, and puts Unknown last', () => {
    const a = file('a.mkv', [S(0, 'video', null), S(1, 'audio', 'eng'), S(2, 'audio', 'en'), S(3, 'audio', 'jpn'), S(4, 'subtitle', 'eng')])
    const b = file('b.mkv', [S(0, 'video', null), S(1, 'audio', 'eng'), S(2, 'audio', null), S(3, 'subtitle', 'spa')])
    const r = summarizeTracks([a, b, null, undefined])
    expect(r.audio).toEqual([{ code: 'eng', label: 'English', files: 2 }, { code: 'jpn', label: 'Japanese', files: 1 }, { code: 'und', label: 'Unknown', files: 1 }])
    expect(r.subs.map((x) => [x.code, x.files])).toEqual([['eng', 1], ['spa', 1]])
  })
})

describe('planTracks: indices and default flags', () => {
  it('keeps video + the chosen tracks by explicit stream index, in file order', () => {
    const p = planTracks(file('a.mkv', base), sel())
    expect(p.video).toEqual([0]); expect(p.audio.map((t) => t.index)).toEqual([2]); expect(p.subs.map((t) => t.index)).toEqual([3])
    expect(p.removedAudio).toBe(1); expect(p.removedSubs).toBe(1); expect(p.skip).toBeNull()
  })
  it('sets default on the first kept track of the preferred language and clears the others', () => {
    const streams = [S(0, 'video', null), S(1, 'audio', 'jpn', true), S(2, 'audio', 'eng'), S(3, 'audio', 'eng'), S(4, 'subtitle', 'eng', true), S(5, 'subtitle', 'eng')]
    const p = planTracks(file('a.mkv', streams), sel({ keepAudio: ['jpn', 'eng'], keepSubs: ['eng'], preferredAudio: 'eng', preferredSub: 'eng' }))
    expect(p.audio.map((t) => [t.index, t.makeDefault])).toEqual([[1, false], [2, true], [3, false]])
    expect(p.subs.map((t) => [t.index, t.makeDefault])).toEqual([[4, true], [5, false]])
  })
  it("'none' clears every subtitle default; null leaves the flags alone", () => {
    expect(planTracks(file('a.mkv', base), sel({ keepSubs: ['eng', 'spa'], preferredSub: 'none' })).subs.map((t) => t.makeDefault)).toEqual([false, false])
    expect(planTracks(file('a.mkv', base), sel({ keepSubs: ['eng', 'spa'] })).subs.map((t) => t.makeDefault)).toEqual([null, null])
  })
  it('if the original default audio is removed and nothing is preferred, the first kept audio becomes default', () => {
    expect(planTracks(file('a.mkv', base), sel()).audio.map((t) => t.makeDefault)).toEqual([true])
  })
  it('a preferred language that is not kept in this file falls back to the rules above', () => {
    expect(planTracks(file('a.mkv', base), sel({ preferredAudio: 'fre' })).audio.map((t) => t.makeDefault)).toEqual([true])
  })
})

describe('planTracks: never zero audio', () => {
  it('keeps the original default audio, with a warning, when no kept language exists in the file', () => {
    const p = planTracks(file('a.mkv', base), sel({ keepAudio: ['fre'] }))
    expect(p.audio.map((t) => t.index)).toEqual([1]) // the default one (Japanese)
    expect(p.warnings.join(' ')).toMatch(/original main audio \(Japanese\)/)
  })
  it('falls back to the first audio when none is flagged default, and when the user ticks nothing', () => {
    const streams = [S(0, 'video', null), S(1, 'audio', 'jpn'), S(2, 'audio', 'eng')]
    expect(planTracks(file('a.mkv', streams), sel({ keepAudio: [] })).audio.map((t) => t.index)).toEqual([1])
  })
  it('a file with no audio at all is fine', () => {
    const p = planTracks(file('a.mkv', [S(0, 'video', null), S(1, 'subtitle', 'eng')]), sel({ keepAudio: [], keepSubs: [] }))
    expect(p.audio).toEqual([]); expect(p.warnings).toEqual([]); expect(p.removedSubs).toBe(1)
  })
  it('unknown-language tracks follow the Unknown checkbox', () => {
    const streams = [S(0, 'video', null), S(1, 'audio', null), S(2, 'audio', 'eng')]
    expect(planTracks(file('a.mkv', streams), sel({ keepAudio: ['und'] })).audio.map((t) => t.index)).toEqual([1])
  })
})

describe('planTracks: skipping', () => {
  it('skips files where every track is kept and no flag would change', () => {
    const p = planTracks(file('a.mkv', base), sel({ keepAudio: ['jpn', 'eng'], keepSubs: ['eng', 'spa'] }))
    expect(p.skip).toMatch(/Nothing to change/)
  })
  it('does not skip when only a default flag would change', () => {
    expect(planTracks(file('a.mkv', base), sel({ keepAudio: ['jpn', 'eng'], keepSubs: ['eng', 'spa'], preferredAudio: 'eng' })).skip).toBeNull()
  })
})

describe('planTracks: containers (MP4 limits)', () => {
  const mp4 = (subs: string[]) => file('a.mp4', [S(0, 'video', null), S(1, 'audio', 'eng', true), ...subs.map((c, i) => S(2 + i, 'subtitle', 'eng', false, c))])
  it('keeps text subtitles and drops picture-based ones, with a warning', () => {
    const p = planTracks(mp4(['mov_text', 'hdmv_pgs_subtitle', 'dvd_subtitle']), sel({ keepSubs: ['eng'] }))
    expect(p.container).toBe('mp4'); expect(p.subs.map((t) => t.index)).toEqual([2])
    expect(p.warnings.join(' ')).toMatch(/2 subtitle track\(s\) cannot be stored in MP4/)
    expect(p.removedSubs).toBe(2)
  })
  it('warns about styled subtitles in MP4', () => {
    expect(planTracks(mp4(['ass']), sel()).warnings.join(' ')).toMatch(/lose their formatting/)
  })
  it('container follows the source; AVI/TS become MKV with a note', () => {
    expect(trackContainer('x.m4v')).toEqual({ container: 'mp4', ext: '.m4v', changed: false })
    expect(trackContainer('x.webm').container).toBe('webm')
    const p = planTracks(file('x.avi', [S(0, 'video', null), S(1, 'audio', 'eng')]), sel())
    expect(p.container).toBe('mkv'); expect(p.ext).toBe('.mkv'); expect(p.skip).toBeNull(); expect(p.warnings[0]).toMatch(/saved as MKV/)
  })
  it('webm keeps only WebVTT subtitles', () => {
    const p = planTracks(file('a.webm', [S(0, 'video', null), S(1, 'audio', 'eng'), S(2, 'subtitle', 'eng', false, 'webvtt'), S(3, 'subtitle', 'eng', false, 'subrip')]), sel())
    expect(p.subs.map((t) => t.index)).toEqual([2])
  })
})
