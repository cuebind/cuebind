import { describe, expect, it } from 'vitest'
import { FORMAT_IDS, formatAvailability, parseEncoderNames, parseMuxerNames } from '@shared/formats'

// Excerpts in the exact layout the processing component prints (header, legend, then one line per entry).
const ENCODERS = ` Encoders:
 V..... = Video
 A..... = Audio
 ------
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC (codec h264)
 V....D libx265              libx265 H.265 / HEVC (codec hevc)
 V....D libvpx-vp9           libvpx VP9 (codec vp9)
 V.S... mpeg4                MPEG-4 part 2
 A....D aac                  AAC (Advanced Audio Coding)
 A....D libmp3lame           libmp3lame MP3 (MPEG audio layer 3) (codec mp3)
 S..... mov_text             MOV text
`
const MUXERS = ` File formats:
 D. = Demuxing supported
 .E = Muxing supported
 --
  E avi             AVI (Audio Video Interleaved)
 DE matroska        Matroska
  E mp4             MP4 (MPEG-4 Part 14)
 DE mov             QuickTime / MOV
  E ogv             Ogg Video
`
describe('capability lists', () => {
  it('parses encoder names, ignoring the legend', () => {
    const e = parseEncoderNames(ENCODERS)
    expect([...e].sort()).toEqual(['aac', 'libmp3lame', 'libvpx-vp9', 'libx264', 'libx265', 'mov_text', 'mpeg4'])
  })
  it('parses muxer names, with or without the demuxing flag', () => {
    expect([...parseMuxerNames(MUXERS)].sort()).toEqual(['avi', 'matroska', 'mov', 'mp4', 'ogv'])
  })
  it('handles Windows line endings and empty input', () => {
    expect(parseEncoderNames(ENCODERS.replace(/\n/g, '\r\n')).has('libx264')).toBe(true)
    expect(parseEncoderNames('').size).toBe(0); expect(parseMuxerNames('').size).toBe(0)
  })
  it('feeds the format availability check: a missing encoder or output format hides it with a plain reason', () => {
    const caps = { encoders: parseEncoderNames(ENCODERS), muxers: parseMuxerNames(MUXERS) }
    const row = (id: (typeof FORMAT_IDS)[number]) => formatAvailability(id, caps)
    expect(row('mp4').ok).toBe(true)  // libx264 + aac + mp4
    expect(row('avi').ok).toBe(true)  // mpeg4 + libmp3lame + avi
    expect(row('webm').ok).toBe(false); expect(row('webm').missing).toEqual(['webm', 'libopus'])
    expect(row('ogv').ok).toBe(false); expect(row('ogv').missing).toEqual(['libtheora', 'libvorbis'])
    expect(row('webm').reason).toMatch(/WebM is not available/); expect(row('webm').reason).not.toMatch(/libopus|ffmpeg|muxer/i)
  })
})
