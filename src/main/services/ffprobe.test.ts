import { describe, expect, it } from 'vitest'
import { parseProbeJson } from './ffprobe'

describe('parseProbeJson', () => {
  it('summarises container, streams, languages and ignores cover art', () => {
    const info = parseProbeJson('a.mkv', {
      format: { format_name: 'matroska,webm', duration: '61.5', size: '1000', bit_rate: '130' },
      streams: [
        { codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
        { codec_type: 'video', codec_name: 'hevc', width: 1920, height: 1080, avg_frame_rate: '24000/1001' },
        { codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'jpn' } },
        { codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'eng', title: 'English' } }
      ]
    })
    expect(info.video).toEqual({ codec: 'hevc', width: 1920, height: 1080, fps: 23.98 })
    expect(info.durationSec).toBe(61.5)
    expect(info.audio).toEqual([{ codec: 'aac', language: 'jpn', channels: 2, bitrate: null }]) // this stream did not report a bit rate
    expect(info.subtitles[0]).toEqual({ index: 3, codec: 'subrip', language: 'eng', title: 'English' })
  })
  it('copes with missing fields', () => {
    const info = parseProbeJson('x', {})
    expect(info.video).toBeNull()
    expect(info.durationSec).toBeNull()
  })
  it('lists every stream with index, language and default flag', () => {
    const info = parseProbeJson('a.mkv', {
      streams: [
        { index: 0, codec_type: 'video', codec_name: 'h264' },
        { index: 1, codec_type: 'audio', codec_name: 'aac', tags: { language: 'eng' }, disposition: { default: 1 } },
        { index: 2, codec_type: 'audio', codec_name: 'aac', tags: { LANGUAGE: 'jpn' }, disposition: { default: 0 } },
        { index: 3, codec_type: 'subtitle', codec_name: 'ass' },
        { index: 4, codec_type: 'attachment', codec_name: 'ttf' }
      ]
    })
    expect(info.streams?.map((s) => [s.index, s.type, s.language, s.isDefault])).toEqual([
      [0, 'video', null, false], [1, 'audio', 'eng', true], [2, 'audio', 'jpn', false], [3, 'subtitle', null, false], [4, 'attachment', null, false]
    ])
  })
  it('reports the extra details the conversion planner needs', () => {
    const info = parseProbeJson('a.ts', {
      streams: [
        { index: 0, codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
        { index: 1, codec_type: 'video', codec_name: 'hevc', pix_fmt: 'yuv420p10le', field_order: 'tt', color_transfer: 'smpte2084' },
        { index: 2, codec_type: 'audio', codec_name: 'ac3', channels: 6, sample_rate: '48000', channel_layout: '5.1(side)', disposition: { default: 1 } },
        { index: 3, codec_type: 'audio', codec_name: 'aac', sample_rate: '44100' },
        { index: 4, codec_type: 'attachment', codec_name: 'ttf' }
      ],
      chapters: [{}, {}]
    })
    expect(info.detail?.video).toEqual({ pixFmt: 'yuv420p10le', bitDepth: 10, fieldOrder: 'tt', colorTransfer: 'smpte2084' })
    expect(info.detail?.audio).toEqual([{ sampleRate: 48000, channelLayout: '5.1(side)', isDefault: true }, { sampleRate: 44100, channelLayout: null, isDefault: false }])
    expect(info.detail).toMatchObject({ chapters: 2, attachedPics: 1, attachments: 1 })
  })
  it('detects bit depth from the explicit field or the pixel format name, and 8 for plain formats', () => {
    const depth = (s: object) => parseProbeJson('x', { streams: [{ codec_type: 'video', codec_name: 'h264', ...s }] }).detail?.video?.bitDepth
    expect(depth({ pix_fmt: 'yuv420p', bits_per_raw_sample: '8' })).toBe(8); expect(depth({ pix_fmt: 'yuv420p12le' })).toBe(12)
    expect(depth({ pix_fmt: 'yuv420p' })).toBe(8); expect(depth({})).toBeNull()
  })
  it('reads each audio track\'s own bit rate (bits per second), and says null when the file does not give one', () => {
    const info = parseProbeJson('a.mkv', {
      format: { bit_rate: '5000000' },
      streams: [
        { codec_type: 'video', codec_name: 'h264', bit_rate: '4800000' },
        { codec_type: 'audio', codec_name: 'ac3', channels: 6, bit_rate: '448000' },
        { codec_type: 'audio', codec_name: 'aac', channels: 2 },
        { codec_type: 'audio', codec_name: 'dts', channels: 6, bit_rate: '0' },
        { codec_type: 'audio', codec_name: 'mp3', channels: 2, bit_rate: 'N/A' }
      ]
    })
    expect(info.audio.map((a) => a.bitrate)).toEqual([448000, null, null, null])
    expect(info.bitrate).toBe(5000000) // the whole file's rate is unchanged
  })
  it('has no chapters or extras for an empty probe', () => {
    expect(parseProbeJson('x', {}).detail).toEqual({ video: null, audio: [], chapters: 0, attachedPics: 0, attachments: 0 })
  })
})
