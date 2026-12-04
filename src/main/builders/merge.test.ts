import { describe, expect, it } from 'vitest'
import { buildMergeArgs } from './merge'

const base = { video: 'C:\\My Videos\\ep 1.mkv', outputPath: 'D:\\out\\ep 1_subbed.mkv', format: 'mkv' as const, existingSubs: [], existingAudio: ['aac'] }

describe('buildMergeArgs (mkv)', () => {
  it('maps everything, copies streams, and tags the new track', () => {
    const { args } = buildMergeArgs({ ...base, subs: [{ path: 'C:\\subs\\ep 1.en.srt', language: 'eng', isDefault: true }] })
    expect(args).toEqual(['-i', base.video, '-i', 'C:\\subs\\ep 1.en.srt', '-map', '0', '-map', '1', '-c', 'copy',
      '-c:s:0', 'srt', '-metadata:s:s:0', 'language=eng', '-disposition:s:0', 'default', base.outputPath])
  })
  it('uses ass for ass/ssa, srt for srt/vtt, and one default only', () => {
    const { args } = buildMergeArgs({ ...base, subs: [
      { path: 'a.ass', language: 'jpn', isDefault: true }, { path: 'b.vtt', language: 'eng', isDefault: true }] })
    expect(args).toContain('ass')
    expect(args.join(' ')).toContain('-c:s:1 srt')
    expect(args.join(' ')).toContain('-disposition:s:0 default')
    expect(args.join(' ')).toContain('-disposition:s:1 0')
  })
  it('keeps existing subtitle tracks, offsets new indexes, and clears their default flag', () => {
    const { args } = buildMergeArgs({ ...base, existingSubs: [{ index: 2, codec: 'subrip' }, { index: 3, codec: 'ass' }],
      subs: [{ path: 'x.srt', language: 'spa', isDefault: true }] })
    const s = args.join(' ')
    expect(s).toContain('-disposition:s:0 0 -disposition:s:1 0')
    expect(s).toContain('-c:s:2 srt -metadata:s:s:2 language=spa -disposition:s:2 default')
    expect(args.indexOf('-map')).toBeLessThan(args.indexOf('-c'))
  })
  it('does not touch existing defaults when no new default is chosen', () => {
    const { args } = buildMergeArgs({ ...base, existingSubs: [{ index: 1, codec: 'subrip' }], subs: [{ path: 'x.srt', language: 'eng', isDefault: false }] })
    expect(args.join(' ')).not.toContain('-disposition:s:0')
  })
  it('never contains re-encode flags for video or audio', () => {
    const { args } = buildMergeArgs({ ...base, subs: [{ path: 'x.srt', language: 'eng', isDefault: false }] })
    expect(args).not.toContain('libx264'); expect(args).not.toContain('-c:v')
  })
})

describe('buildMergeArgs (mp4)', () => {
  const mp4 = { ...base, format: 'mp4' as const, outputPath: 'out.mp4' }
  it('uses mov_text, maps video/audio explicitly and warns about ASS', () => {
    const { args, warnings } = buildMergeArgs({ ...mp4, subs: [{ path: 'x.ass', language: 'eng', isDefault: true }] })
    expect(args).toEqual(expect.arrayContaining(['-map', '0:V', '-map', '0:a?', '-c:s', 'mov_text', '-movflags', '+faststart']))
    expect(warnings.some((w) => /ASS/.test(w))).toBe(true)
  })
  it('drops bitmap subtitles with a warning and converts incompatible audio to AAC', () => {
    const { args, warnings } = buildMergeArgs({ ...mp4, existingAudio: ['dts'], existingSubs: [{ index: 3, codec: 'hdmv_pgs_subtitle' }, { index: 4, codec: 'subrip' }],
      subs: [{ path: 'x.srt', language: 'eng', isDefault: false }] })
    const s = args.join(' ')
    expect(s).toContain('-map 0:4'); expect(s).not.toContain('-map 0:3')
    expect(s).toContain('-c:a:0 aac')
    expect(s).toContain('-metadata:s:s:1 language=eng') // kept text track is index 0
    expect(warnings).toHaveLength(2)
  })
})
