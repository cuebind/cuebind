import { describe, expect, it } from 'vitest'
import { planAudioExtract, type AudioExtractOptions } from '@shared/audioExtract'
import { AUDIO_TARGET_IDS, type AudioTargetId } from '@shared/formats'
import type { MediaInfo, StreamDetail } from '@shared/types'
import { buildAudioArgs } from './audio'

const file = (tracks: { codec: string; language: string; channels?: number; isDefault?: boolean }[], path = 'in.mkv'): MediaInfo => {
  const streams: StreamDetail[] = [{ index: 0, type: 'video', codec: 'h264', language: null, title: null, isDefault: true }]
  tracks.forEach((t, i) => streams.push({ index: i + 1, type: 'audio', codec: t.codec, language: t.language, title: null, isDefault: t.isDefault ?? false }))
  return { path, container: 'x', durationSec: 10, sizeBytes: 1, bitrate: 1, video: null, audio: tracks.map((t) => ({ codec: t.codec, language: t.language, channels: t.channels ?? 2, bitrate: null })), subtitles: [], streams }
}
const build = (info: MediaInfo, target: AudioTargetId, o: Partial<AudioExtractOptions> = {}, out = `out.${target}`) =>
  buildAudioArgs(info.path, planAudioExtract(info, { target, kbps: null, track: null, reencode: false, ...o }), target, out)

describe('buildAudioArgs', () => {
  const two = file([{ codec: 'ac3', language: 'jpn', isDefault: true }, { codec: 'ac3', language: 'eng' }])

  it('MP3: the exact args', () => {
    expect(build(two, 'mp3', { kbps: 192 }, 'out.mp3')).toEqual([
      '-i', 'in.mkv', '-vn', '-sn', '-dn', '-map', '0:1', '-map_metadata', '0', '-map_chapters', '-1', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3', 'out.mp3'
    ])
  })
  it('maps only the chosen track, by its stream index', () => {
    const a = build(two, 'aac', { track: 'eng' })
    expect(a.filter((x) => x === '-map')).toHaveLength(1)
    expect(a[a.indexOf('-map') + 1]).toBe('0:2')
    expect(a.join(' ')).not.toMatch(/0:a|0:v|0:s|-map -/)
  })
  it('drops picture, subtitles, data and chapters, keeps tags', () => {
    const a = build(two, 'flac')
    for (const f of ['-vn', '-sn', '-dn']) expect(a).toContain(f)
    expect(a.slice(a.indexOf('-map_metadata'), a.indexOf('-map_metadata') + 2)).toEqual(['-map_metadata', '0'])
    expect(a.slice(a.indexOf('-map_chapters'), a.indexOf('-map_chapters') + 2)).toEqual(['-map_chapters', '-1'])
  })
  it('always names the container, right before the output file, whatever the extension', () => {
    const want = { mp3: 'mp3', aac: 'ipod', flac: 'flac', opus: 'ogg' } as const
    for (const id of AUDIO_TARGET_IDS) { const a = build(two, id); expect(a.slice(-3)).toEqual(['-f', want[id], `out.${id}`]) }
  })
  it('Opus is written by the ogg muxer (a valid .opus), AAC by the m4a one', () => {
    expect(build(two, 'opus', {}, 'o.opus').slice(-3)).toEqual(['-f', 'ogg', 'o.opus'])
    expect(build(two, 'aac', {}, 'o.m4a').slice(-3)).toEqual(['-f', 'ipod', 'o.m4a'])
  })
  it('+faststart only for m4a', () => {
    expect(build(two, 'aac')).toEqual(expect.arrayContaining(['-movflags', '+faststart']))
    for (const id of ['mp3', 'flac', 'opus'] as const) expect(build(two, id)).not.toContain('-movflags')
  })
  it('copy: -c:a copy and nothing that re-encodes', () => {
    const a = build(file([{ codec: 'aac', language: 'eng' }]), 'aac')
    expect(a).toEqual(['-i', 'in.mkv', '-vn', '-sn', '-dn', '-map', '0:1', '-map_metadata', '0', '-map_chapters', '-1', '-c:a', 'copy', '-movflags', '+faststart', '-f', 'ipod', 'out.aac'])
    expect(a.join(' ')).not.toMatch(/-b:a|-ac|-af|libmp3lame|libopus/)
  })
  it('FLAC has no bit rate', () => {
    const a = build(two, 'flac', { kbps: 192 })
    expect(a).toEqual(expect.arrayContaining(['-c:a', 'flac'])); expect(a).not.toContain('-b:a')
  })
  it('each lossy format gets the chosen bit rate, or its default', () => {
    expect(build(two, 'aac', { kbps: 256 })).toEqual(expect.arrayContaining(['-c:a', 'aac', '-b:a', '256k']))
    expect(build(two, 'opus')).toEqual(expect.arrayContaining(['-c:a', 'libopus', '-b:a', '96k']))
    expect(build(two, 'mp3', { kbps: 777 })).toEqual(expect.arrayContaining(['-b:a', '192k']))
  })
  it('MP3 from 5.1 is mixed down to stereo with -ac 2', () => {
    const a = build(file([{ codec: 'ac3', language: 'eng', channels: 6 }]), 'mp3')
    expect(a).toEqual(expect.arrayContaining(['-ac', '2'])); expect(a).not.toContain('-af')
  })
  it('Opus from 5.1 converts the layout and does not down-mix', () => {
    const a = build(file([{ codec: 'ac3', language: 'eng', channels: 6 }]), 'opus')
    expect(a).toEqual(expect.arrayContaining(['-af', 'aformat=channel_layouts=5.1'])); expect(a).not.toContain('-ac')
  })
  it('Opus from an odd layout is mixed down to stereo', () => {
    const a = build(file([{ codec: 'ac3', language: 'eng', channels: 5 }]), 'opus')
    expect(a).toEqual(expect.arrayContaining(['-ac', '2'])); expect(a).not.toContain('-af')
  })
  it('paths with spaces and non-Latin letters stay single arguments', () => {
    const a = buildAudioArgs('C:\\My Vidéos\\a b.mkv', planAudioExtract(two, { target: 'mp3', kbps: null, track: null, reencode: false }), 'mp3', 'D:\\o ut\\音楽.mp3')
    expect(a.filter((x) => x.includes(' '))).toEqual(['C:\\My Vidéos\\a b.mkv', 'D:\\o ut\\音楽.mp3'])
  })
  it('program-stream sources get the same timestamp fix as everywhere else', () => {
    const a = build(file([{ codec: 'mp2', language: 'eng' }], 'movie.vob'), 'mp3')
    expect(a.slice(0, 4)).toEqual(['-fflags', '+genpts', '-i', 'movie.vob'])
  })
  it('refuses to build for a file with no audio', () => {
    expect(() => build(file([]), 'mp3')).toThrow()
  })
  it('is an args array: no element is a joined command line', () => {
    for (const id of AUDIO_TARGET_IDS) for (const arg of build(two, id)) expect(arg).not.toMatch(/^-\S+ \S/)
  })
})
