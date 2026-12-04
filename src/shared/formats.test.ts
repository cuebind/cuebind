import { describe, expect, it } from 'vitest'
import {
  AUDIO_ENCODERS, AUDIO_TARGETS, AUDIO_TARGET_IDS, FORMATS, FORMAT_IDS, MPEG_RATES, VIDEO_ENCODERS, audioCodecLabel, audioTargetAvailability, formatAvailability, formatHoldsAudio, formatHoldsVideo, isAudioTargetId,
  formatOfPath, isFormatId, nearestMpegRate, qscaleFromCrf, requiredFor, theoraQFromCrf, videoCodecLabel
} from './formats'

describe('formats table invariants', () => {
  it.each(FORMAT_IDS.map((id) => [id]))('%s is internally consistent', (id) => {
    const f = FORMATS[id]
    expect(f.id).toBe(id)
    expect(f.extension).toMatch(/^\.[a-z0-9]+$/)
    expect(f.hint.length).toBeGreaterThan(10)
    // The default encoders exist in the encoder tables, and what they make is allowed in the container.
    const v = VIDEO_ENCODERS[f.defaultVideoEncoder], a = AUDIO_ENCODERS[f.defaultAudioEncoder]
    expect(v).toBeDefined(); expect(a).toBeDefined()
    expect(formatHoldsVideo(id, v!.codec)).toBe(true)
    expect(formatHoldsAudio(id, a!.codec)).toBe(true)
  })
  it('lists every id once, with unique extensions per family', () => {
    expect(new Set(FORMAT_IDS).size).toBe(FORMAT_IDS.length)
    expect(new Set(FORMAT_IDS.map((i) => FORMATS[i].extension)).size).toBe(FORMAT_IDS.length)
  })
  it('groups MP4, MKV and WebM as common and the rest as other', () => {
    expect(FORMAT_IDS.filter((i) => FORMATS[i].group === 'common')).toEqual(['mp4', 'mkv', 'webm'])
  })
  it('hints and labels never name the processing engine', () => {
    const text = JSON.stringify(FORMAT_IDS.map((i) => [FORMATS[i].label, FORMATS[i].hint, FORMATS[i].copyWarnings]))
    expect(text).not.toMatch(/ffmpeg|ffprobe|libx26|libvpx|stream copy|remux|mux/i)
  })
  it('keeps the 0.3 copy rules for MP4 and MKV', () => {
    for (const c of ['h264', 'hevc', 'av1', 'mpeg4', 'mpeg2video', 'vp9']) expect(formatHoldsVideo('mp4', c)).toBe(true)
    for (const c of ['aac', 'ac3', 'eac3', 'mp3', 'mp2', 'opus', 'flac', 'alac']) expect(formatHoldsAudio('mp4', c)).toBe(true)
    expect(formatHoldsVideo('mp4', 'vp8')).toBe(false); expect(formatHoldsAudio('mp4', 'dts')).toBe(false)
    expect(formatHoldsVideo('mkv', 'anything')).toBe(true); expect(formatHoldsAudio('mkv', 'dts')).toBe(true)
  })
  it('holds exactly what the spec says for the other containers', () => {
    expect(formatHoldsVideo('webm', 'vp9')).toBe(true); expect(formatHoldsVideo('webm', 'h264')).toBe(false)
    expect(formatHoldsAudio('webm', 'aac')).toBe(false)
    expect(formatHoldsAudio('avi', 'pcm_s16le')).toBe(true); expect(formatHoldsAudio('mov', 'pcm_s24le')).toBe(true)
    expect(formatHoldsVideo('mov', 'prores')).toBe(true); expect(formatHoldsVideo('avi', 'hevc')).toBe(false)
    expect(formatHoldsVideo('mpeg', 'h264')).toBe(false); expect(formatHoldsAudio('mpeg', 'aac')).toBe(false)
    expect(formatHoldsVideo('ts', 'hevc')).toBe(true); expect(formatHoldsVideo('flv', 'hevc')).toBe(false)
    expect(formatHoldsVideo('3gp', 'h263')).toBe(true); expect(formatHoldsVideo('ogv', 'theora')).toBe(true)
    expect(formatHoldsVideo('wmv', 'vc1')).toBe(true)
  })
  it('only MKV keeps attachments; subtitle policies match what the muxers accept', () => {
    expect(FORMAT_IDS.filter((i) => FORMATS[i].attachments)).toEqual(['mkv'])
    expect(FORMATS.webm.subtitles).toEqual({ kind: 'text-as', codec: 'webvtt' })
    expect(FORMATS.mp4.subtitles).toEqual({ kind: 'text-as', codec: 'mov_text' })
    for (const id of ['avi', 'wmv', 'flv', 'mpeg', 'ts', 'ogv', '3gp'] as const) expect(FORMATS[id].subtitles.kind).toBe('none')
  })
  it('isFormatId guards unknown values', () => { expect(isFormatId('avi')).toBe(true); expect(isFormatId('gif')).toBe(false); expect(isFormatId(3)).toBe(false) })
})

describe('quality mapping', () => {
  it('keeps "lower CRF = better" for every legacy scale', () => {
    for (let c = 16; c < 40; c++) {
      expect(qscaleFromCrf(c + 1)).toBeGreaterThanOrEqual(qscaleFromCrf(c))   // q: lower = better
      expect(theoraQFromCrf(c + 1)).toBeLessThanOrEqual(theoraQFromCrf(c))    // theora q: higher = better
    }
  })
  it('stays inside each encoder range', () => {
    for (const c of [0, 10, 18, 23, 28, 35, 51, 100]) {
      expect(qscaleFromCrf(c)).toBeGreaterThanOrEqual(2); expect(qscaleFromCrf(c)).toBeLessThanOrEqual(31)
      expect(theoraQFromCrf(c)).toBeGreaterThanOrEqual(1); expect(theoraQFromCrf(c)).toBeLessThanOrEqual(10)
    }
  })
  it('matches the documented sample points', () => {
    expect([18, 23, 28, 35].map(qscaleFromCrf)).toEqual([2, 4, 5, 8])
    expect([18, 23, 28, 35].map(theoraQFromCrf)).toEqual([10, 8, 6, 3])
  })
})

describe('MPEG frame rates', () => {
  it('has the 8 legal rates', () => { expect(MPEG_RATES).toHaveLength(8) })
  it('recognises legal rates (with probe rounding) and snaps the rest', () => {
    expect(nearestMpegRate(29.97)).toMatchObject({ num: 30000, den: 1001, exact: true })
    expect(nearestMpegRate(23.98)).toMatchObject({ num: 24000, den: 1001, exact: true })
    expect(nearestMpegRate(25)).toMatchObject({ num: 25, den: 1, exact: true })
    expect(nearestMpegRate(15)).toMatchObject({ num: 24000, den: 1001, exact: false })
    expect(nearestMpegRate(120)).toMatchObject({ num: 60, den: 1, exact: false })
    expect(nearestMpegRate(27)).toMatchObject({ exact: false })
  })
})

describe('names and paths', () => {
  it('labels codecs in plain words', () => {
    expect(videoCodecLabel('h264')).toBe('H.264'); expect(videoCodecLabel('weird')).toBe('WEIRD')
    expect(audioCodecLabel('aac')).toBe('AAC'); expect(audioCodecLabel('pcm_s16le')).toBe('PCM')
  })
  it('finds the format from the extension', () => {
    expect(formatOfPath('C:\\v\\a b.MKV')).toBe('mkv'); expect(formatOfPath('/x/y.m4v')).toBe('mp4')
    expect(formatOfPath('a.wmv')).toBe('wmv'); expect(formatOfPath('a.asf')).toBe('wmv'); expect(formatOfPath('a.3g2')).toBe('3gp')
    expect(formatOfPath('a.m2ts')).toBe('ts'); expect(formatOfPath('a.vob')).toBe('mpeg'); expect(formatOfPath('a.txt')).toBeNull()
  })
})

describe('availability in a build', () => {
  const all = { encoders: new Set(Object.keys(VIDEO_ENCODERS).concat(Object.keys(AUDIO_ENCODERS))), muxers: new Set(FORMAT_IDS.map((i) => FORMATS[i].muxer)) }
  it('is ok when everything is there', () => { for (const id of FORMAT_IDS) expect(formatAvailability(id, all).ok).toBe(true) })
  it('reports a missing encoder with a plain reason that names no component', () => {
    const caps = { encoders: new Set([...all.encoders].filter((e) => e !== 'libtheora')), muxers: all.muxers }
    const r = formatAvailability('ogv', caps)
    expect(r.ok).toBe(false); expect(r.missing).toEqual(['libtheora']); expect(r.reason).toBe('OGV is not available: this installation is missing a component it needs.')
    expect(formatAvailability('mp4', caps).ok).toBe(true)
  })
  it('reports a missing muxer', () => {
    const caps = { encoders: all.encoders, muxers: new Set([...all.muxers].filter((m) => m !== 'asf')) }
    expect(formatAvailability('wmv', caps).missing).toEqual(['asf'])
  })
  it('requiredFor lists muxer and default encoders', () => { expect(requiredFor('webm')).toEqual({ muxer: 'webm', encoders: ['libvpx-vp9', 'libopus'] }) })
})

describe('stream rewrites and channel layouts', () => {
  it('copyBsf only names video codecs the format really holds', () => {
    for (const id of FORMAT_IDS) for (const codec of Object.keys(FORMATS[id].copyBsf ?? {})) expect(formatHoldsVideo(id, codec), `${id}/${codec}`).toBe(true)
    expect(FORMATS.avi.copyBsf).toEqual({ h264: 'h264_mp4toannexb' })
  })
  it('encoders with a layout table list sizes they can write, and always stereo', () => {
    for (const e of Object.values(AUDIO_ENCODERS)) if (e.layouts) {
      expect(e.layouts[2]).toBe('stereo')
      for (const n of Object.keys(e.layouts)) expect(Number(n)).toBeLessThanOrEqual(e.maxChannels)
    }
    expect(AUDIO_ENCODERS['libopus']!.layouts![6]).toBe('5.1')
  })
})

describe('audio-only targets (Edit > Audio)', () => {
  it('has MP3, AAC, FLAC and Opus with the extensions people expect', () => {
    expect(AUDIO_TARGET_IDS).toEqual(['mp3', 'aac', 'flac', 'opus'])
    expect(AUDIO_TARGET_IDS.map((i) => AUDIO_TARGETS[i].extension)).toEqual(['.mp3', '.m4a', '.flac', '.opus'])
  })
  it.each(AUDIO_TARGET_IDS.map((id) => [id]))('%s is internally consistent', (id) => {
    const t = AUDIO_TARGETS[id as 'mp3']
    expect(t.id).toBe(id)
    const enc = AUDIO_ENCODERS[t.encoder]
    expect(enc).toBeDefined()
    expect(enc!.codec).toBe(t.codec) // a source track with this codec can be copied as it is
    expect(t.maxChannels).toBe(enc!.maxChannels)
    expect(t.hint.length).toBeGreaterThan(10)
    if (t.lossless) { expect(t.kbpsChoices).toEqual([]); expect(t.defaultKbps).toBe(0) }
    else { expect(t.kbpsChoices.length).toBe(4); expect(t.kbpsChoices).toContain(t.defaultKbps) }
  })
  it('offers the bit rates the brief asks for', () => {
    expect(AUDIO_TARGETS.mp3.kbpsChoices).toEqual([128, 192, 256, 320])
    expect(AUDIO_TARGETS.aac.kbpsChoices).toEqual([96, 128, 192, 256])
    expect(AUDIO_TARGETS.opus.kbpsChoices).toEqual([64, 96, 128, 192])
  })
  it('MP3 is stereo at most, and Opus keeps its layout table', () => {
    expect(AUDIO_TARGETS.mp3.maxChannels).toBe(2)
    expect(AUDIO_ENCODERS[AUDIO_TARGETS.opus.encoder]!.layouts![6]).toBe('5.1')
  })
  it('Opus goes through the ogg muxer and AAC through the m4a one', () => {
    expect(AUDIO_TARGETS.opus.muxer).toBe('ogg'); expect(AUDIO_TARGETS.aac.muxer).toBe('ipod')
  })
  it('hints and labels never name the processing engine', () => {
    expect(JSON.stringify(AUDIO_TARGET_IDS.map((i) => [AUDIO_TARGETS[i].label, AUDIO_TARGETS[i].hint]))).not.toMatch(/ffmpeg|ffprobe|lame|libopus|encoder|muxer|ogg/i)
  })
  it('availability needs the encoder and the muxer, and says so in plain words', () => {
    const all = { encoders: new Set(['libmp3lame', 'aac', 'flac', 'libopus']), muxers: new Set(['mp3', 'ipod', 'flac', 'ogg']) }
    for (const id of AUDIO_TARGET_IDS) expect(audioTargetAvailability(id, all)).toEqual({ id, ok: true, missing: [], reason: null })
    const noOpus = audioTargetAvailability('opus', { ...all, encoders: new Set(['aac']) })
    expect(noOpus.ok).toBe(false); expect(noOpus.missing).toEqual(['libopus']); expect(noOpus.reason).toBe('Opus is not available: this installation is missing a component it needs.')
    const noMux = audioTargetAvailability('aac', { ...all, muxers: new Set(['mp3']) })
    expect(noMux.missing).toEqual(['ipod']); expect(noMux.reason).not.toMatch(/ipod/)
  })
  it('isAudioTargetId', () => {
    expect(isAudioTargetId('mp3')).toBe(true); expect(isAudioTargetId('wav')).toBe(false); expect(isAudioTargetId(3)).toBe(false)
  })
  it('no video format got FLAC as a default audio encoder by the new table row', () => {
    for (const id of FORMAT_IDS) expect(FORMATS[id].defaultAudioEncoder).not.toBe('flac')
  })
})
