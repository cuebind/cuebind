import { describe, expect, it } from 'vitest'
import { AUDIO_ENCODERS, AUDIO_TARGETS, AUDIO_TARGET_IDS } from './formats'
import {
  NO_AUDIO_MESSAGE, audioTracksOf, effectiveTrackChoice, isLosslessAudio, kbpsFor, planAudioExtract, summarizeAudioPlans, type AudioExtractOptions
} from './audioExtract'
import { summarizeTracks } from './tracks'
import type { MediaInfo, StreamDetail } from './types'

interface Track { codec: string; language: string | null; channels?: number; isDefault?: boolean }
/** A probed file: one video stream (index 0) then the given audio tracks (index 1, 2, ...). */
const file = (tracks: Track[], path = 'C:\\v\\Show S01E01.mkv'): MediaInfo => {
  const streams: StreamDetail[] = [{ index: 0, type: 'video', codec: 'h264', language: null, title: null, isDefault: true }]
  tracks.forEach((t, i) => streams.push({ index: i + 1, type: 'audio', codec: t.codec, language: t.language, title: null, isDefault: t.isDefault ?? false }))
  return {
    path, container: 'matroska,webm', durationSec: 60, sizeBytes: 1_000_000, bitrate: 1000, video: { codec: 'h264', width: 1280, height: 720, fps: 24 },
    audio: tracks.map((t) => ({ codec: t.codec, language: t.language, channels: t.channels ?? 2, bitrate: null })), subtitles: [], streams
  }
}
const opts = (o: Partial<AudioExtractOptions> = {}): AudioExtractOptions => ({ target: 'mp3', kbps: null, track: null, reencode: false, ...o })

describe('which track', () => {
  const two = file([{ codec: 'aac', language: 'jpn', isDefault: true }, { codec: 'aac', language: 'eng' }])
  it('uses the track flagged default', () => {
    const p = planAudioExtract(two, opts())
    expect(p.streamIndex).toBe(1); expect(p.language).toBe('jpn'); expect(p.warnings).toEqual([])
  })
  it('uses the default flag even when it is not the first track', () => {
    expect(planAudioExtract(file([{ codec: 'aac', language: 'eng' }, { codec: 'aac', language: 'jpn', isDefault: true }]), opts()).streamIndex).toBe(2)
  })
  it('uses the first track when none is flagged', () => {
    expect(planAudioExtract(file([{ codec: 'aac', language: 'eng' }, { codec: 'aac', language: 'jpn' }]), opts()).streamIndex).toBe(1)
  })
  it('uses the first track of the chosen language, however the language is written in the file', () => {
    const f = file([{ codec: 'aac', language: 'jpn', isDefault: true }, { codec: 'aac', language: 'en' }, { codec: 'aac', language: 'eng' }])
    const p = planAudioExtract(f, opts({ track: 'eng' }))
    expect(p.streamIndex).toBe(2); expect(p.language).toBe('eng'); expect(p.warnings).toEqual([])
  })
  it('falls back to the default track with a warning when the language is not in the file', () => {
    const p = planAudioExtract(two, opts({ track: 'fre' }))
    expect(p.streamIndex).toBe(1)
    expect(p.warnings).toEqual(['There is no French audio in this file, so its default track (Japanese) was used.'])
  })
  it('says which track it used only when there is a choice', () => {
    expect(planAudioExtract(two, opts({ track: 'eng' })).trackText).toBe('Uses audio track 2 of 2 (English)')
    expect(planAudioExtract(file([{ codec: 'aac', language: 'eng' }]), opts()).trackText).toBeNull()
  })
  it('maps by the stream index of the file, not the position among audio tracks', () => {
    const f = file([{ codec: 'aac', language: 'eng' }])
    f.streams = [{ index: 0, type: 'video', codec: 'h264', language: null, title: null, isDefault: true }, { index: 3, type: 'audio', codec: 'aac', language: 'eng', title: null, isDefault: true }]
    expect(planAudioExtract(f, opts()).streamIndex).toBe(3)
  })
  it('lists audio tracks in file order with their channels', () => {
    expect(audioTracksOf(file([{ codec: 'ac3', language: 'eng', channels: 6 }, { codec: 'aac', language: 'jpn' }]))).toEqual([
      { index: 1, position: 0, codec: 'ac3', language: 'eng', channels: 6, isDefault: false },
      { index: 2, position: 1, codec: 'aac', language: 'jpn', channels: 2, isDefault: false }
    ])
  })
})

describe('files with no audio', () => {
  it('are skipped with a plain reason', () => {
    const p = planAudioExtract(file([]), opts())
    expect(p.skip).toBe('No audio in this file'); expect(p.skip).toBe(NO_AUDIO_MESSAGE)
    expect(p.streamIndex).toBeNull(); expect(p.action).toBeNull(); expect(p.summary).toBe('No audio in this file')
  })
  it('a file probed without stream details but with audio is not called silent', () => {
    const f = file([{ codec: 'aac', language: 'eng' }]); delete f.streams
    expect(planAudioExtract(f, opts()).skip).toMatch(/could not read/)
  })
})

describe('copy or convert', () => {
  const matching = [['mp3', 'mp3'], ['aac', 'aac'], ['flac', 'flac'], ['opus', 'opus']] as const
  it.each(matching.map((m) => [...m]))('a %s track going into %s is copied by default', (codec, target) => {
    const p = planAudioExtract(file([{ codec: codec!, language: 'eng' }]), opts({ target: target as 'mp3' }))
    expect(p.action).toBe('copy'); expect(p.encoder).toBeNull(); expect(p.kbps).toBeNull(); expect(p.summary).toBe('Copies the audio, no quality loss')
  })
  it('every target copies exactly the codec its table row names', () => {
    for (const id of AUDIO_TARGET_IDS) expect(planAudioExtract(file([{ codec: AUDIO_TARGETS[id].codec, language: 'eng' }]), opts({ target: id })).action).toBe('copy')
  })
  it('"Re-encode anyway" converts a lossy track at the chosen bit rate', () => {
    const p = planAudioExtract(file([{ codec: 'aac', language: 'eng' }]), opts({ target: 'aac', reencode: true, kbps: 256 }))
    expect(p.action).toBe('encode'); expect(p.kbps).toBe(256); expect(p.encoder).toBe('aac'); expect(p.summary).toBe('Converts to AAC at 256 kbps')
    expect(p.notes).toEqual(['Converting AAC again costs a little quality.'])
  })
  it('"Re-encode anyway" does nothing for FLAC: there is no bit rate to change', () => {
    expect(planAudioExtract(file([{ codec: 'flac', language: 'eng' }]), opts({ target: 'flac', reencode: true })).action).toBe('copy')
  })
  it('another codec is converted at the format default when no bit rate is chosen', () => {
    const p = planAudioExtract(file([{ codec: 'ac3', language: 'eng' }]), opts())
    expect(p.action).toBe('encode'); expect(p.kbps).toBe(192); expect(p.summary).toBe('Converts to MP3 at 192 kbps')
    expect(planAudioExtract(file([{ codec: 'ac3', language: 'eng' }]), opts({ target: 'aac' })).kbps).toBe(128)
    expect(planAudioExtract(file([{ codec: 'ac3', language: 'eng' }]), opts({ target: 'opus' })).kbps).toBe(96)
  })
  it('a bit rate the format does not offer becomes its default; FLAC never has one', () => {
    expect(planAudioExtract(file([{ codec: 'ac3', language: 'eng' }]), opts({ kbps: 999 })).kbps).toBe(192)
    expect(planAudioExtract(file([{ codec: 'ac3', language: 'eng' }]), opts({ target: 'opus', kbps: 320 })).kbps).toBe(96)
    const f = planAudioExtract(file([{ codec: 'ac3', language: 'eng' }]), opts({ target: 'flac', kbps: 192 }))
    expect(f.kbps).toBeNull(); expect(f.summary).toBe('Converts to FLAC, no quality loss')
  })
  it('kbpsFor follows the table', () => {
    for (const id of AUDIO_TARGET_IDS) {
      const t = AUDIO_TARGETS[id]
      if (t.lossless) expect(kbpsFor(id, 128)).toBeNull()
      else { expect(kbpsFor(id, null)).toBe(t.defaultKbps); for (const k of t.kbpsChoices) expect(kbpsFor(id, k)).toBe(k) }
    }
  })
  it('the output extension comes from the target', () => {
    expect(planAudioExtract(file([{ codec: 'aac', language: 'eng' }]), opts({ target: 'aac' })).ext).toBe('.m4a')
    expect(planAudioExtract(file([{ codec: 'aac', language: 'eng' }]), opts({ target: 'opus' })).ext).toBe('.opus')
  })
  it('copying keeps the source channels untouched, whatever the format could hold', () => {
    const p = planAudioExtract(file([{ codec: 'aac', language: 'eng', channels: 8 }]), opts({ target: 'aac' }))
    expect(p.action).toBe('copy'); expect(p.channels).toBeNull(); expect(p.layout).toBeNull(); expect(p.warnings).toEqual([])
  })
})

describe('channels', () => {
  const surround = (target: 'mp3' | 'aac' | 'flac' | 'opus', channels: number, codec = 'ac3') => planAudioExtract(file([{ codec, language: 'eng', channels }]), opts({ target }))
  it('MP3 mixes 5.1 down to stereo, with a warning', () => {
    const p = surround('mp3', 6)
    expect(p.channels).toBe(2); expect(p.layout).toBeNull()
    expect(p.warnings).toEqual(['The audio has 6 channels, but MP3 holds at most stereo, so it was mixed down to stereo.'])
  })
  it('MP3 leaves mono and stereo alone', () => {
    for (const n of [1, 2]) { const p = surround('mp3', n); expect(p.channels).toBeNull(); expect(p.warnings).toEqual([]) }
  })
  it('Opus converts 5.1 and 7.1 to the layout it knows, without a warning', () => {
    for (const [n, layout] of [[6, '5.1'], [8, '7.1']] as const) { const p = surround('opus', n); expect(p.layout).toBe(layout); expect(p.channels).toBeNull(); expect(p.warnings).toEqual([]) }
  })
  it('Opus mixes an unusual layout (5.0) down to stereo, with a warning', () => {
    const p = surround('opus', 5)
    expect(p.layout).toBeNull(); expect(p.channels).toBe(2); expect(p.warnings[0]).toMatch(/cannot hold in this form, so it was mixed down to stereo/)
  })
  it('AAC and FLAC keep surround as it is', () => {
    for (const t of ['aac', 'flac'] as const) { const p = surround(t, 6); expect(p.channels).toBeNull(); expect(p.layout).toBeNull(); expect(p.warnings).toEqual([]) }
  })
  it('an unknown channel count is left alone', () => {
    const f = file([{ codec: 'ac3', language: 'eng' }]); f.audio[0]!.channels = null
    const p = planAudioExtract(f, opts()); expect(p.channels).toBeNull(); expect(p.warnings).toEqual([])
  })
  it('the table stays in step with the encoders', () => {
    for (const id of AUDIO_TARGET_IDS) expect(AUDIO_TARGETS[id].maxChannels).toBe(AUDIO_ENCODERS[AUDIO_TARGETS[id].encoder]!.maxChannels)
  })
})

describe('notes about quality', () => {
  it('a lossless source loses nothing when converted, so there is no note', () => {
    expect(planAudioExtract(file([{ codec: 'flac', language: 'eng' }]), opts()).notes).toEqual([])
    expect(planAudioExtract(file([{ codec: 'pcm_s16le', language: 'eng' }]), opts({ target: 'flac' })).notes).toEqual([])
  })
  it('lossy to lossy costs a little quality', () => {
    expect(planAudioExtract(file([{ codec: 'ac3', language: 'eng' }]), opts()).notes).toEqual(['Converting from AC-3 to MP3 costs a little quality.'])
  })
  it('lossy to FLAC will not sound better and is much bigger', () => {
    expect(planAudioExtract(file([{ codec: 'aac', language: 'eng' }]), opts({ target: 'flac' })).notes[0]).toMatch(/will not sound better/)
  })
  it('isLosslessAudio', () => {
    for (const c of ['flac', 'alac', 'truehd', 'pcm_s24le']) expect(isLosslessAudio(c)).toBe(true)
    for (const c of ['aac', 'mp3', 'ac3', 'opus', 'vorbis', 'dts']) expect(isLosslessAudio(c)).toBe(false)
  })
})

describe('the "Which track" choice', () => {
  const files = [file([{ codec: 'aac', language: 'jpn', isDefault: true }, { codec: 'aac', language: 'eng' }]), file([{ codec: 'aac', language: 'eng', isDefault: true }])]
  const langs = summarizeTracks(files).audio
  it('lists each language with the number of files, like the Tracks tool', () => {
    expect(langs.map((l) => `${l.label} audio - ${l.files}`)).toEqual(['English audio - 2', 'Japanese audio - 1'])
  })
  it('a choice only counts while a listed file has that language', () => {
    expect(effectiveTrackChoice('eng', langs)).toBe('eng')
    expect(effectiveTrackChoice('fre', langs)).toBeNull()
    expect(effectiveTrackChoice(null, langs)).toBeNull()
    expect(effectiveTrackChoice('eng', [])).toBeNull()
  })
})

describe('the batch line', () => {
  const p = (info: MediaInfo, o = opts()) => planAudioExtract(info, o)
  it('counts copied, converted and skipped files', () => {
    const plans = [p(file([{ codec: 'mp3', language: 'eng' }])), p(file([{ codec: 'ac3', language: 'eng' }])), p(file([{ codec: 'ac3', language: 'eng' }])), p(file([]))]
    expect(summarizeAudioPlans(plans)).toBe('3 of 4 files will give an audio file (1 copied, 2 converted, 1 skipped)')
  })
  it('says nothing about skipping when nothing is skipped, and handles one file and none', () => {
    expect(summarizeAudioPlans([p(file([{ codec: 'ac3', language: 'eng' }]))])).toBe('1 of 1 file will give an audio file (1 converted)')
    expect(summarizeAudioPlans([])).toBe('No files added yet')
    expect(summarizeAudioPlans([p(file([]))])).toBe('0 of 1 file will give an audio file (1 skipped)')
  })
})

describe('wording', () => {
  it('never names the processing engine', () => {
    const texts: string[] = []
    for (const id of AUDIO_TARGET_IDS) for (const codec of ['ac3', 'aac', 'mp3', 'flac', 'opus', 'dts']) for (const channels of [1, 2, 5, 6, 8]) {
      const plan = planAudioExtract(file([{ codec, language: 'eng', channels }, { codec: 'aac', language: 'jpn' }]), opts({ target: id, track: 'fre' }))
      texts.push(plan.summary, plan.trackText ?? '', ...plan.warnings, ...plan.notes)
    }
    expect(texts.join('\n')).not.toMatch(/ffmpeg|ffprobe|libmp3lame|libopus|libx26|encoder|muxer|-ac\b|aformat/i)
  })
})
