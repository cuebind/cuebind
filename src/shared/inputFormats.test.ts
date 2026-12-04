import { describe, expect, it } from 'vitest'
import { CORE_VIDEO_EXT, INPUT_DEMUXER, SUB_EXT, VIDEO_EXT, containerLabel, extensionOf, isSubtitlePath, isVideoPath, noFilesMessage, pickerFilters, readFlags } from './inputFormats'
import { FORMATS } from './formats'

describe('input format list', () => {
  it('keeps the original seven first, in order, and adds the new types', () => {
    expect([...VIDEO_EXT.slice(0, 7)]).toEqual(['mkv', 'mp4', 'avi', 'mov', 'webm', 'm4v', 'ts'])
    expect([...CORE_VIDEO_EXT]).toEqual([...VIDEO_EXT.slice(0, 7)])
    for (const e of ['flv', 'wmv', 'asf', '3gp', '3g2', 'mpg', 'mpeg', 'm2ts', 'mts', 'vob', 'ogv', 'mxf']) expect(VIDEO_EXT).toContain(e)
  })
  it('has no duplicates, no dots, only lower case, and never overlaps the subtitle list', () => {
    expect(new Set(VIDEO_EXT).size).toBe(VIDEO_EXT.length)
    for (const e of [...VIDEO_EXT, ...SUB_EXT]) expect(e).toMatch(/^[a-z0-9]+$/)
    for (const e of VIDEO_EXT) expect(SUB_EXT).not.toContain(e)
  })
  it('names a reader for every accepted extension', () => {
    for (const e of VIDEO_EXT) expect(INPUT_DEMUXER[e]).toBeTruthy()
  })
  it('every output format extension can also be opened as input', () => {
    for (const f of Object.values(FORMATS)) expect(VIDEO_EXT).toContain(f.extension.slice(1))
  })
})

describe('path checks', () => {
  it('reads the extension from Windows and POSIX paths, any case', () => {
    expect(extensionOf('C:\\My Videos\\Ünï Clip.MKV')).toBe('mkv')
    expect(extensionOf('/a/b.c/clip.Flv')).toBe('flv')
    expect(extensionOf('C:\\dir.v1\\noext')).toBe('')
    expect(extensionOf('C:\\dir\\.mkv')).toBe('') // a hidden name, not an extension
    expect(extensionOf('clip.')).toBe('')
  })
  it('accepts videos and subtitles and nothing else', () => {
    expect(isVideoPath('D:\\x\\movie.VOB')).toBe(true)
    expect(isVideoPath('movie.srt')).toBe(false)
    expect(isVideoPath('notes.txt')).toBe(false)
    expect(isVideoPath(42)).toBe(false)
    expect(isVideoPath(undefined)).toBe(false)
    expect(isSubtitlePath('a.b.en.SRT')).toBe(true)
    expect(isSubtitlePath('a.mkv')).toBe(false)
  })
})

describe('messages and filters', () => {
  it('lists every accepted type in the "nothing found" lines and never names the engine', () => {
    for (const m of [noFilesMessage(false), noFilesMessage(true)]) {
      for (const e of VIDEO_EXT) expect(m).toContain(e)
      expect(m).not.toMatch(/ffmpeg|ffprobe/i)
    }
    expect(noFilesMessage(true)).toContain('srt, ass, ssa, vtt')
    expect(noFilesMessage(false)).not.toContain('srt')
  })
  it('builds dialog filters without dots', () => {
    const media = pickerFilters('media')
    expect(media).toHaveLength(1)
    expect(media[0]!.extensions).toEqual([...VIDEO_EXT, ...SUB_EXT])
    expect(pickerFilters('subtitle')[0]!.extensions).toEqual([...SUB_EXT])
    expect(pickerFilters('video')[0]!.extensions).toEqual([...VIDEO_EXT])
    for (const f of [...media, ...pickerFilters('video')]) for (const e of f.extensions) expect(e).not.toContain('.')
  })
})

describe('containerLabel', () => {
  it('names the container using the probe name and the extension', () => {
    expect(containerLabel('matroska,webm', 'a.mkv')).toBe('MKV')
    expect(containerLabel('matroska,webm', 'a.webm')).toBe('WebM')
    expect(containerLabel('mov,mp4,m4a,3gp,3g2,mj2', 'a.mp4')).toBe('MP4')
    expect(containerLabel('mov,mp4,m4a,3gp,3g2,mj2', 'a.m4v')).toBe('MP4')
    expect(containerLabel('mov,mp4,m4a,3gp,3g2,mj2', 'a.MOV')).toBe('MOV')
    expect(containerLabel('mov,mp4,m4a,3gp,3g2,mj2', 'a.3g2')).toBe('3GP')
    expect(containerLabel('avi', 'a.avi')).toBe('AVI')
    expect(containerLabel('mpegts', 'a.m2ts')).toBe('TS')
    expect(containerLabel('flv', 'a.flv')).toBe('FLV')
    expect(containerLabel('asf', 'a.wmv')).toBe('WMV')
    expect(containerLabel('asf', 'a.asf')).toBe('ASF')
    expect(containerLabel('mpeg', 'a.mpg')).toBe('MPEG')
    expect(containerLabel('mpeg', 'a.vob')).toBe('VOB')
    expect(containerLabel('ogg', 'a.ogv')).toBe('OGV')
    expect(containerLabel('mxf', 'a.mxf')).toBe('MXF')
    expect(containerLabel('weird', 'a.xyz')).toBe('WEIRD')
  })
})

describe('readFlags', () => {
  it('asks for generated timestamps for MPEG program streams only', () => {
    for (const e of ['mpg', 'MPEG', 'vob']) expect(readFlags(`C:\\dvd\\clip.${e}`)).toEqual(['-fflags', '+genpts'])
    for (const e of VIDEO_EXT.filter((x) => !['mpg', 'mpeg', 'vob'].includes(x))) expect(readFlags(`clip.${e}`)).toEqual([])
  })
})
