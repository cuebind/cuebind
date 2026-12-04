import { describe, expect, it } from 'vitest'
import { planTracks } from '@shared/tracks'
import type { MediaInfo, StreamDetail } from '@shared/types'
import { buildTracksArgs } from './tracks'

const S = (index: number, type: StreamDetail['type'], language: string | null, isDefault = false, codec = type === 'audio' ? 'aac' : type === 'subtitle' ? 'subrip' : 'h264'): StreamDetail => ({ index, type, codec, language, title: null, isDefault })
const info = (path: string, streams: StreamDetail[]): MediaInfo => ({ path, container: 'x', durationSec: 1, sizeBytes: 1, bitrate: 1, video: null, audio: [], subtitles: [], streams })
const sel = { keepAudio: ['eng'], keepSubs: ['eng'], preferredAudio: 'eng', preferredSub: 'eng' }

describe('buildTracksArgs', () => {
  const mkv = info('in.mkv', [S(0, 'video', null), S(1, 'audio', 'jpn', true), S(2, 'audio', 'eng'), S(3, 'subtitle', 'spa', true), S(4, 'subtitle', 'eng'), S(5, 'attachment', null, false, 'ttf')])
  it('MKV: explicit indices, chapters, attachments, copy, default flags', () => {
    expect(buildTracksArgs('in.mkv', planTracks(mkv, sel), 'out.mkv')).toEqual([
      '-i', 'in.mkv', '-map_chapters', '0', '-map', '0:0', '-map', '0:2', '-map', '0:4', '-map', '0:t?', '-c', 'copy',
      '-disposition:a:0', 'default', '-disposition:s:0', 'default', 'out.mkv'
    ])
  })
  it('never uses metadata-map expressions or re-encodes', () => {
    const a = buildTracksArgs('in.mkv', planTracks(mkv, sel), 'out.mkv')
    expect(a.join(' ')).not.toMatch(/0:a:|0:s:|-c:v|libx|-map -/)
    expect(a).toContain('copy')
  })
  it('keeps several tracks of a language and moves the flag', () => {
    const m = info('in.mkv', [S(0, 'video', null), S(1, 'audio', 'eng', true), S(2, 'audio', 'eng'), S(3, 'audio', 'jpn')])
    const a = buildTracksArgs('in.mkv', planTracks(m, { ...sel, keepAudio: ['eng', 'jpn'], preferredAudio: 'jpn', keepSubs: [] }), 'o.mkv')
    expect(a).toEqual(expect.arrayContaining(['-disposition:a:0', '0', '-disposition:a:1', '0', '-disposition:a:2', 'default']))
  })
  it('MP4: no attachments, mov_text for text subtitles, faststart, picture subtitles left out', () => {
    const m = info('in.mp4', [S(0, 'video', null), S(1, 'audio', 'eng', true), S(2, 'subtitle', 'eng', false, 'mov_text'), S(3, 'subtitle', 'eng', false, 'hdmv_pgs_subtitle')])
    const a = buildTracksArgs('in.mp4', planTracks(m, { ...sel, keepSubs: ['eng'] }), 'out.mp4')
    expect(a).not.toContain('0:t?'); expect(a).toContain('0:2'); expect(a).not.toContain('0:3')
    expect(a.slice(-3)).toEqual(['-movflags', '+faststart', 'out.mp4'])
  })
  it('converts mov_text to srt when a file ends up in MKV', () => {
    const m = info('in.avi', [S(0, 'video', null), S(1, 'audio', 'eng', true), S(2, 'subtitle', 'eng', false, 'mov_text')])
    expect(buildTracksArgs('in.avi', planTracks(m, { ...sel, preferredAudio: null, preferredSub: null }), 'o.mkv')).toEqual(expect.arrayContaining(['-c:s:0', 'srt']))
  })
  it('a path with spaces and unicode is one argument', () => {
    expect(buildTracksArgs('C:\\My Vidéos\\a b.mkv', planTracks(mkv, sel), 'D:\\o ut.mkv').filter((x) => x.includes(' '))).toEqual(['C:\\My Vidéos\\a b.mkv', 'D:\\o ut.mkv'])
  })
})

describe('MPEG program stream inputs', () => {
  it('generate timestamps on read so copying into MKV works (VOB, MPG, MPEG only)', () => {
    const m = (path: string) => info(path, [S(0, 'video', null, false, 'mpeg2video'), S(1, 'audio', 'eng', true, 'ac3')])
    const a = buildTracksArgs('D:\\dvd\\a.vob', planTracks(m('D:\\dvd\\a.vob'), sel), 'o.mkv')
    expect(a.slice(0, 4)).toEqual(['-fflags', '+genpts', '-i', 'D:\\dvd\\a.vob'])
    expect(buildTracksArgs('a.mkv', planTracks(m('a.mkv'), sel), 'o.mkv')[0]).toBe('-i')
  })
})
