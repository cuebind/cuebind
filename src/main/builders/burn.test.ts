import { describe, expect, it } from 'vitest'
import { BURN_CRF, buildBurnArgs, subtitlesFilter, type BurnInput } from './burn'

describe('subtitlesFilter (escaping for ffmpeg filter syntax)', () => {
  it('escapes the Windows drive colon and uses forward slashes', () => {
    expect(subtitlesFilter('C:\\Subs\\a.srt')).toBe(String.raw`subtitles=filename=C\\:/Subs/a.srt`)
  })
  it('leaves spaces and unicode alone', () => {
    expect(subtitlesFilter('D:\\Mijn Ondertitels\\ünï ç.srt')).toBe(String.raw`subtitles=filename=D\\:/Mijn Ondertitels/ünï ç.srt`)
  })
  it('escapes quotes, brackets, commas and semicolons at both levels', () => {
    expect(subtitlesFilter('C:\\Sath wik\\it\'s [1], a;b.en.srt'))
      .toBe(String.raw`subtitles=filename=C\\:/Sath wik/it\\\'s \[1\]\, a\;b.en.srt`)
  })
  it('handles POSIX paths too', () => {
    expect(subtitlesFilter('/home/me/x.srt')).toBe('subtitles=filename=/home/me/x.srt')
  })
})

const base = (o: Partial<BurnInput> = {}): BurnInput => ({
  video: 'C:\\v\\Episode 1.mkv', subtitle: 'C:\\s\\Episode 1.en.srt', outputPath: 'out.mkv', format: 'mkv',
  existingSubs: [], existingAudio: ['aac'], ...o
})

describe('buildBurnArgs', () => {
  it('re-encodes video to H.264 with the filter, and copies audio', () => {
    const b = buildBurnArgs(base())
    const s = b.args.join(' ')
    expect(b.args.slice(0, 2)).toEqual(['-i', 'C:\\v\\Episode 1.mkv']) // path passed through untouched
    expect(s).toContain(`-c:v libx264 -crf ${BURN_CRF} -preset medium -pix_fmt yuv420p -c:a copy`)
    expect(b.args[b.args.indexOf('-vf') + 1]).toBe(subtitlesFilter('C:\\s\\Episode 1.en.srt'))
    expect(s).toContain('-map 0:V:0'); expect(b.args[b.args.length - 1]).toBe('out.mkv')
    expect(b.warnings).toEqual([])
  })
  it('does not add the subtitle file as an input (it is drawn, not muxed)', () => {
    expect(base().subtitle && buildBurnArgs(base()).args.filter((a) => a === '-i')).toHaveLength(1)
  })
  it('keeps existing subtitle tracks in MKV, turning mov_text into srt', () => {
    const s = buildBurnArgs(base({ existingSubs: [{ index: 2, codec: 'subrip' }, { index: 3, codec: 'hdmv_pgs_subtitle' }, { index: 4, codec: 'mov_text' }] })).args.join(' ')
    expect(s).toContain('-map 0:2'); expect(s).toContain('-map 0:3'); expect(s).toContain('-map 0:4')
    expect(s).toContain('-c:s copy'); expect(s).toContain('-c:s:2 srt')
  })
  it('MP4 keeps text tracks as mov_text, drops picture-based ones with a warning, and fast-starts', () => {
    const b = buildBurnArgs(base({ format: 'mp4', outputPath: 'out.mp4', existingSubs: [{ index: 2, codec: 'subrip' }, { index: 3, codec: 'hdmv_pgs_subtitle' }] }))
    const s = b.args.join(' ')
    expect(s).toContain('-map 0:2'); expect(s).not.toContain('-map 0:3')
    expect(s).toContain('-c:s mov_text'); expect(s).toContain('-movflags +faststart')
    expect(b.warnings.some((w) => /1 picture-based/.test(w))).toBe(true)
  })
  it('MP4 converts audio it cannot hold', () => {
    const b = buildBurnArgs(base({ format: 'mp4', outputPath: 'o.mp4', existingAudio: ['aac', 'dts'] }))
    expect(b.args.join(' ')).toContain('-c:a:1 aac -b:a:1 192k')
    expect(b.args.join(' ')).not.toContain('-c:a:0')
    expect(b.warnings).toHaveLength(1)
  })
  it('has no subtitle codec flags when there are no existing tracks', () => {
    expect(buildBurnArgs(base()).args.join(' ')).not.toContain('-c:s')
  })
})
