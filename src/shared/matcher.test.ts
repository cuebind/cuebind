import { describe, expect, it } from 'vitest'
import { autoMatch, buildRows, detectLanguage, emptyEdits, episodeKey, parseSubtitleName } from './matcher'

describe('language detection', () => {
  it.each([
    ['Show.S01E01.en.srt', 'eng'], ['Show.S01E01.eng.srt', 'eng'], ['Show.S01E01.English.srt', 'eng'],
    ['Show.es.srt', 'spa'], ['Show.fr.srt', 'fre'], ['Show.pt-BR.srt', 'por'], ['Show.en.forced.srt', 'eng'],
    ['Show.S01E01.srt', 'und']
  ])('%s -> %s', (name, lang) => expect(detectLanguage(name)).toBe(lang))
  it('strips language and flag suffixes from the stem', () => {
    expect(parseSubtitleName('C:\\x\\Show.S01E02.en.sdh.srt').stem).toBe('Show.S01E02')
  })
})

describe('episodeKey', () => {
  it.each([
    ['Show.S01E02.mkv', 1, 2], ['show s1e2', 1, 2], ['Show 1x02', 1, 2], ['Show - Episode 2', null, 2],
    ['Show Season 2 Episode 5', 2, 5], ['Show - 07 [1080p]', null, 7]
  ])('%s', (name, season, episode) => expect(episodeKey(name)).toEqual({ season, episode }))
  it('ignores resolutions like 1920x1080', () => expect(episodeKey('Movie.1920x1080.mkv')).toBeNull())
})

describe('autoMatch', () => {
  it('matches identical base names, ignoring language suffix', () => {
    const m = autoMatch(['D:\\v\\Movie One.mkv'], ['D:\\s\\Movie One.en.srt'])
    expect(m.get('D:\\s\\Movie One.en.srt')).toEqual({ video: 'D:\\v\\Movie One.mkv', confidence: 'exact' })
  })
  it('matches by season/episode when names differ', () => {
    const m = autoMatch(['Show.S01E02.1080p.WEB.mkv', 'Show.S01E03.1080p.WEB.mkv'], ['Show 1x02 English.srt', 'Show.S01E03.srt'])
    expect(m.get('Show 1x02 English.srt')?.video).toBe('Show.S01E02.1080p.WEB.mkv')
    expect(m.get('Show 1x02 English.srt')?.confidence).toBe('episode')
    expect(m.get('Show.S01E03.srt')?.video).toBe('Show.S01E03.1080p.WEB.mkv')
  })
  it('falls back to fuzzy matching, flagged low confidence', () => {
    const m = autoMatch(['The Great Heist 2021.mkv'], ['The Great Heist (2021) subs.srt'])
    expect(m.get('The Great Heist (2021) subs.srt')?.confidence).toBe('low')
  })
  it('never fuzzy-pairs different episodes', () => {
    const m = autoMatch(['Show.S01E02.mkv'], ['Show.S01E05.srt'])
    expect(m.size).toBe(0)
  })
  it('leaves unrelated files unmatched', () => {
    expect(autoMatch(['Alpha.mkv'], ['Zzzz Qqq.srt']).size).toBe(0)
  })
  it('prefers the same folder when base names repeat', () => {
    const m = autoMatch(['S1\\Episode 1.mkv', 'S2\\Episode 1.mkv'], ['S2\\Episode 1.srt'])
    expect(m.get('S2\\Episode 1.srt')?.video).toBe('S2\\Episode 1.mkv')
  })
  it('supports several subtitles per video', () => {
    const { rows } = buildRows(['A.S01E01.mkv'], ['A.S01E01.en.srt', 'A.S01E01.es.srt'], emptyEdits())
    expect(rows[0]!.subs.map((s) => s.language)).toEqual(['eng', 'spa'])
  })
})

describe('buildRows edits', () => {
  const videos = ['A.S01E01.mkv', 'A.S01E02.mkv'], subs = ['A.S01E01.en.srt', 'A.S01E02.en.srt']
  it('applies manual moves, removals, language and default', () => {
    const e = emptyEdits()
    e.assign['A.S01E01.en.srt'] = 'A.S01E02.mkv'
    e.assign['A.S01E02.en.srt'] = null
    e.language['A.S01E01.en.srt'] = 'fre'
    const r = buildRows(videos, subs, e)
    expect(r.rows[1]!.subs).toEqual([{ path: 'A.S01E01.en.srt', language: 'fre', confidence: 'manual' }])
    expect(r.unmatchedSubs).toEqual(['A.S01E02.en.srt'])
    expect(r.rows[0]!.subs).toHaveLength(0)
  })
  it('defaults to the first subtitle unless the user chose another', () => {
    const e = emptyEdits()
    const v = ['A.mkv'], s = ['A.en.srt', 'A.es.srt']
    expect(buildRows(v, s, e).rows[0]!.defaultSub).toBe('A.en.srt')
    e.defaults['A.mkv'] = 'A.es.srt'
    expect(buildRows(v, s, e).rows[0]!.defaultSub).toBe('A.es.srt')
  })
})
