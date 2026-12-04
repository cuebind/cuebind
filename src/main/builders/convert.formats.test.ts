// Builder arguments for every output format. The planner's decisions are tested in shared/planner.test.ts; this file checks that
// they turn into the right arguments, and that the original MP4/MKV/WebM arguments did not move.
import { describe, expect, it } from 'vitest'
import { FORMATS, FORMAT_IDS, qscaleFromCrf, theoraQFromCrf, type FormatId } from '@shared/formats'
import type { ConvertOptions, MediaInfo } from '@shared/types'
import { ConvertPlanError, buildConvertArgs } from './convert'

const info = (over: Partial<MediaInfo> = {}, detail: Partial<NonNullable<MediaInfo['detail']>> = {}): MediaInfo => ({
  path: 'C:\\v\\in file.mkv', container: 'matroska,webm', durationSec: 10, sizeBytes: 1000, bitrate: 1,
  video: { codec: 'h264', width: 1280, height: 720, fps: 25 }, audio: [{ codec: 'aac', language: 'eng', channels: 2, bitrate: null }], subtitles: [],
  detail: { video: { pixFmt: 'yuv420p', bitDepth: 8, fieldOrder: 'progressive', colorTransfer: null }, audio: [{ sampleRate: 48000, channelLayout: 'stereo', isDefault: true }], chapters: 0, attachedPics: 0, attachments: 0, ...detail },
  ...over
})
const opts = (o: Partial<ConvertOptions> = {}): ConvertOptions => ({ preset: 'same', container: 'mp4', rateMode: 'crf', crf: 23, videoKbps: 2500, targetMB: 25, audioKbps: 192, speed: 'medium', audio: 'auto', keepSubs: true, maxHeight: null, ...o })
const build = (i: MediaInfo, o: Partial<ConvertOptions>) => buildConvertArgs(i.path, i, 'out', opts(o))
const joined = (i: MediaInfo, o: Partial<ConvertOptions>) => build(i, o).args.join(' ')
const src = (codec: string, extra: Partial<MediaInfo> = {}) => info({ video: { codec, width: 1280, height: 720, fps: 25 }, ...extra })

describe('every format builds a job that ends in the output path', () => {
  it.each(FORMAT_IDS.map((id) => [id]))('%s', (id) => {
    const i = src('vp8', { audio: [{ codec: 'vorbis', language: 'eng', channels: 2, bitrate: null }] }) // fits almost nowhere, so everything is re-encoded
    const b = build(i, { container: id })
    expect(b.args[b.args.length - 1]).toBe('out')
    expect(b.container).toBe(id)
    // The three original formats are chosen by extension as before; the others name their muxer explicitly.
    const f = b.args.indexOf('-f')
    if (id === 'mp4' || id === 'mkv' || id === 'webm') expect(f).toBe(-1)
    else expect(b.args[f + 1]).toBe(FORMATS[id].muxer)
    expect(b.args.includes('+faststart')).toBe(id === 'mp4' || id === 'mov')
    expect(b.args).toContain('-map'); expect(b.args.join(' ')).toContain('-map 0:V?')
  })
})

describe('default encoders and quality mapping per target (same quality, source that must be re-encoded)', () => {
  const vp8 = src('vp8')
  it('MP4/MOV/FLV/TS use H.264 with CRF as is (MKV just copies VP8)', () => {
    for (const id of ['mp4', 'mov', 'flv', 'ts'] as FormatId[]) expect(joined(vp8, { container: id, crf: 21 }), id).toContain('-c:v libx264 -crf 21 -preset medium -pix_fmt yuv420p')
  })
  it('WebM uses VP9: CRF with the bitrate cap off, and the speed setting becomes the encoder\'s own knobs', () => {
    expect(joined(src('h264'), { container: 'webm', crf: 30 })).toContain('-c:v libvpx-vp9 -crf 30 -b:v 0 -deadline good -cpu-used 2 -row-mt 1 -pix_fmt yuv420p')
    expect(joined(src('h264'), { container: 'webm', speed: 'ultrafast' })).toContain('-deadline realtime -cpu-used 8')
    expect(joined(src('h264'), { container: 'webm', speed: 'slow' })).toContain('-cpu-used 1')
  })
  it('legacy encoders (AVI, WMV, FLV-native, MPEG) map CRF to a quality scale: lower CRF = lower q = better', () => {
    expect(joined(vp8, { container: 'avi', crf: 23 })).toContain(`-c:v mpeg4 -q:v ${qscaleFromCrf(23)} -tag:v xvid -pix_fmt yuv420p`)
    expect(joined(vp8, { container: 'wmv', crf: 18 })).toContain(`-c:v wmv2 -q:v ${qscaleFromCrf(18)}`)
    expect(joined(vp8, { container: 'mpeg', crf: 28 })).toContain(`-c:v mpeg2video -q:v ${qscaleFromCrf(28)}`)
    expect(qscaleFromCrf(18)).toBeLessThan(qscaleFromCrf(35))
  })
  it('Theora maps CRF to its own scale where HIGHER is better', () => {
    expect(joined(vp8, { container: 'ogv', crf: 23 })).toContain(`-c:v libtheora -q:v ${theoraQFromCrf(23)}`)
    expect(theoraQFromCrf(18)).toBeGreaterThan(theoraQFromCrf(35))
  })
  it('3GP uses baseline H.264', () => { expect(joined(src('vp9'), { container: '3gp' })).toContain('-profile:v baseline') })
  it('bitrate mode is -b:v for every encoder, and never combines with a CRF or quality argument', () => {
    for (const id of FORMAT_IDS.filter((f) => f !== 'mkv' && f !== 'webm')) { // MKV and WebM would just copy VP8
      const s = joined(src('vp8'), { container: id, rateMode: 'bitrate', videoKbps: 1800 })
      expect(s, id).toContain('-b:v 1800k'); expect(s, id).not.toMatch(/-crf|-q:v/)
    }
    const webm = joined(src('h264'), { container: 'webm', rateMode: 'bitrate', videoKbps: 1800 })
    expect(webm).toContain('-c:v libvpx-vp9 -b:v 1800k'); expect(webm).not.toMatch(/-crf|-b:v 0/)
  })
  it('audio: each target\'s usual codec, with the chosen bitrate', () => {
    const a = (id: FormatId) => joined(src('h264', { audio: [{ codec: 'dts', language: null, channels: 2, bitrate: null }] }), { container: id, audioKbps: 128 })
    expect(a('mp4')).toContain('-c:a:0 aac -b:a:0 128k'); expect(a('webm')).toContain('-c:a:0 libopus -b:a:0 128k')
    expect(a('avi')).toContain('-c:a:0 libmp3lame -b:a:0 128k'); expect(a('wmv')).toContain('-c:a:0 wmav2 -b:a:0 128k')
    expect(a('mpeg')).toContain('-c:a:0 mp2 -b:a:0 128k'); expect(a('ogv')).toContain('-c:a:0 libvorbis -b:a:0 128k')
    expect(a('3gp')).toContain('-c:a:0 aac')
  })
})

describe('copy where the target allows it', () => {
  it('H.264/AAC into MP4, MOV, FLV, TS and 3GP is a pure copy', () => {
    for (const id of ['mp4', 'mov', 'flv', 'ts', '3gp', 'mkv'] as FormatId[]) {
      const b = build(info(), { container: id })
      expect(b.mode, id).toBe('copy'); expect(b.args.join(' '), id).toContain('-c:v copy'); expect(b.args.join(' '), id).toContain('-c:a copy')
      expect(b.args.join(' '), id).not.toMatch(/-c:a:0|-crf|libx/)
    }
  })
  it('MPEG-4 copied into AVI gets the tag players expect', () => { expect(joined(src('mpeg4', { audio: [{ codec: 'mp3', language: null, channels: 2, bitrate: null }] }), { container: 'avi' })).toContain('-c:v copy -tag:v xvid') })
  it('H.265 copied into MP4 or MOV gets the Apple tag; into MKV or TS no tag', () => {
    expect(joined(src('hevc'), { container: 'mp4' })).toContain('-c:v copy -tag:v hvc1')
    expect(joined(src('hevc'), { container: 'mov' })).toContain('-tag:v hvc1')
    expect(joined(src('hevc'), { container: 'mkv' })).not.toContain('-tag:v')
    expect(joined(src('hevc'), { container: 'ts' })).not.toContain('-tag:v')
  })
  it('warns when a copied stream plays badly (H.264 in AVI) and names the file', () => {
    const b = build(src('h264', { audio: [{ codec: 'ac3', language: null, channels: 2, bitrate: null }] }), { container: 'avi' })
    expect(b.mode).toBe('copy'); expect(b.warnings.join(' ')).toMatch(/in file\.mkv: H\.264 in AVI/)
  })
})

describe('stream rewrites that some formats need', () => {
  it('H.264 copied into AVI is converted to the layout AVI uses; into other formats it is not touched', () => {
    expect(joined(info(), { container: 'avi' })).toContain('-c:v copy -bsf:v h264_mp4toannexb')
    for (const id of ['mp4', 'mov', 'flv', 'ts', '3gp', 'mkv'] as FormatId[]) expect(joined(info(), { container: id }), id).not.toContain('-bsf')
    expect(joined(src('mpeg4'), { container: 'avi' })).not.toContain('-bsf') // only H.264 needs it
    expect(joined(src('vp8'), { container: 'avi' })).not.toContain('-bsf') // re-encoded, nothing to rewrite
  })
  it('5.1 audio going to Opus is converted to the 5.1 layout Opus accepts; stereo needs nothing', () => {
    const surround = src('h264', { audio: [{ codec: 'ac3', language: 'eng', channels: 6, bitrate: null }] })
    expect(joined(surround, { container: 'webm' })).toContain('-c:a:0 libopus -b:a:0 192k -filter:a:0 aformat=channel_layouts=5.1')
    expect(joined(src('h264'), { container: 'webm' })).not.toContain('aformat')
    // the same rule when every track is converted
    expect(joined(surround, { container: 'webm', audio: 'aac' })).toContain('-filter:a:0 aformat=channel_layouts=5.1')
  })
  it('an unusual channel count Opus cannot hold is mixed down to stereo, with a warning', () => {
    const odd = src('h264', { audio: [{ codec: 'ac3', language: 'eng', channels: 5, bitrate: null }] })
    const b = build(odd, { container: 'webm' })
    expect(b.args.join(' ')).toContain('-ac:a:0 2'); expect(b.args.join(' ')).not.toContain('aformat'); expect(b.warnings.join(' ')).toMatch(/mixed down to stereo/)
  })
})

describe('picture problems are fixed only when re-encoding', () => {
  it('odd dimensions get an even-size filter, even ones do not', () => {
    expect(joined(src('vp8', { video: { codec: 'vp8', width: 161, height: 91, fps: 25 } }), { container: 'mp4' })).toContain('-vf scale=trunc(iw/2)*2:trunc(ih/2)*2')
    expect(joined(src('vp8'), { container: 'mp4' })).not.toContain('-vf')
    expect(joined(info({ video: { codec: 'h264', width: 161, height: 91, fps: 25 } }), { container: 'mp4' })).not.toContain('-vf') // copy: untouched
  })
  it('10-bit sources become 8-bit (with a warning) for encoders that need it; H.265 keeps its own format', () => {
    const deep = src('hevc', { video: { codec: 'hevc', width: 1280, height: 720, fps: 25 } }); deep.detail!.video!.bitDepth = 10
    const toAvi = build(deep, { container: 'avi' })
    expect(toAvi.args.join(' ')).toContain('-pix_fmt yuv420p'); expect(toAvi.warnings.join(' ')).toMatch(/10-bit/)
    expect(joined(deep, { preset: 'smaller', container: 'mkv' })).not.toContain('-pix_fmt')
  })
  it('interlaced video is de-interlaced one frame per frame, never doubling the rate', () => {
    const il = src('mpeg2video'); il.detail!.video!.fieldOrder = 'tt'
    const s = joined(il, { container: 'avi' })
    expect(s).toContain('yadif=mode=send_frame'); expect(s).not.toContain('send_field')
  })
  it('MPEG gets a legal frame rate, ahead of any size filter', () => {
    const odd = src('h264', { video: { codec: 'h264', width: 161, height: 91, fps: 10 } })
    const b = build(odd, { container: 'mpeg' })
    expect(b.args.join(' ')).toContain('-vf fps=24000/1001,scale=trunc(iw/2)*2:trunc(ih/2)*2')
    expect(b.warnings.join(' ')).toMatch(/standard frame rates/)
    expect(joined(src('h264', { video: { codec: 'h264', width: 1280, height: 720, fps: 29.97 } }), { container: 'mpeg' })).not.toContain('fps=') // already legal
  })
})

describe('audio tracks', () => {
  const surround = src('h264', { audio: [{ codec: 'ac3', language: 'eng', channels: 6, bitrate: null }] })
  it('mixes down to what the encoder can hold, with a warning', () => {
    const b = build(surround, { container: 'avi', audio: 'aac' }) // AVI holds AC-3, but the person asked for everything converted
    expect(b.args.join(' ')).toMatch(/-c:a libmp3lame -b:a 192k/); expect(b.args.join(' ')).toContain('-ac:a:0 2'); expect(b.warnings.join(' ')).toMatch(/mixed down to stereo/)
  })
  it('keeps every track where the format allows several', () => {
    const two = src('h264', { audio: [{ codec: 'aac', language: 'eng', channels: 2, bitrate: null }, { codec: 'aac', language: 'fra', channels: 2, bitrate: null }] })
    expect(joined(two, { container: 'avi' })).toContain('-map 0:a?')
  })
  it('keeps only the default track (numbered) where the format holds one, with a warning', () => {
    const two = src('h264', { audio: [{ codec: 'aac', language: 'eng', channels: 2, bitrate: null }, { codec: 'aac', language: 'fra', channels: 2, bitrate: null }] }, )
    two.detail!.audio = [{ sampleRate: 48000, channelLayout: 'stereo', isDefault: false }, { sampleRate: 48000, channelLayout: 'stereo', isDefault: true }]
    const b = build(two, { container: 'flv' })
    expect(b.args.join(' ')).toContain('-map 0:a:1'); expect(b.args.join(' ')).not.toContain('-map 0:a?'); expect(b.warnings.join(' ')).toMatch(/holds one audio track/)
  })
  it('a file without audio stays without audio, and nothing is invented', () => {
    const none = src('vp8', { audio: [] }); none.detail!.audio = []
    const b = build(none, { container: 'avi' })
    expect(b.args.join(' ')).not.toMatch(/-c:a:|libmp3lame/)
  })
  it('the per-track overrides count output tracks, not source tracks', () => {
    const two = src('h264', { audio: [{ codec: 'aac', language: 'eng', channels: 2, bitrate: null }, { codec: 'dts', language: 'fra', channels: 2, bitrate: null }] })
    two.detail!.audio = [{ sampleRate: 48000, channelLayout: 'stereo', isDefault: false }, { sampleRate: 48000, channelLayout: 'stereo', isDefault: true }]
    expect(joined(two, { container: 'mp4' })).toContain('-c:a:1 aac') // MP4 holds many tracks: DTS (track 2) converted, AAC (track 1) copied
    expect(joined(two, { container: 'wmv' })).toContain('-c:a:0 wmav2') // WMV holds one: the default (DTS) is output track 0
  })
})

describe('subtitles and chapters per target', () => {
  const subs = [{ index: 2, codec: 'subrip', language: 'eng', title: null }, { index: 3, codec: 'hdmv_pgs_subtitle', language: 'eng', title: null }, { index: 4, codec: 'mov_text', language: 'spa', title: null }]
  it('formats without subtitles drop them all and say how many', () => {
    for (const id of ['avi', 'wmv', 'flv', 'mpeg', 'ts', 'ogv', '3gp'] as FormatId[]) {
      const b = build(src('h264', { subtitles: subs }), { container: id })
      expect(b.args.join(' '), id).not.toMatch(/-map 0:[234]|-c:s/); expect(b.warnings.join(' '), id).toMatch(/3 subtitle tracks were left out.*Choose MKV/)
    }
  })
  it('MOV converts text to mov_text; WebM converts text to WebVTT; both drop pictures', () => {
    const mov = joined(src('h264', { subtitles: subs }), { container: 'mov' })
    expect(mov).toContain('-map 0:2'); expect(mov).toContain('-map 0:4'); expect(mov).not.toContain('-map 0:3'); expect(mov).toContain('-c:s mov_text')
    expect(joined(src('vp9', { subtitles: subs }), { container: 'webm' })).toContain('-c:s webvtt')
  })
  it('MKV keeps everything and fonts; mov_text becomes SRT', () => {
    const s = joined(src('h264', { subtitles: subs }), { container: 'mkv' })
    expect(s).toContain('-map 0:3'); expect(s).toContain('-map 0:t?'); expect(s).toContain('-c:s copy'); expect(s).toContain('-c:s:2 srt')
  })
  it('chapters are left out explicitly where the format cannot hold them', () => {
    const ch = info({}, { chapters: 3 })
    expect(joined(ch, { container: 'avi' })).toContain('-map_chapters -1'); expect(build(ch, { container: 'avi' }).warnings.join(' ')).toMatch(/cannot hold chapters/)
    expect(joined(ch, { container: 'mp4' })).not.toContain('-map_chapters')
    expect(joined(info(), { container: 'avi' })).not.toContain('-map_chapters') // nothing to leave out
  })
})

describe('presets with the new formats', () => {
  it('"Smaller file" is H.265 in MP4, MKV, MOV and TS (no Apple tag in TS) and a plain refusal elsewhere', () => {
    for (const id of ['mp4', 'mkv', 'mov'] as FormatId[]) expect(joined(info(), { preset: 'smaller', container: id, crf: 28 }), id).toContain('-c:v libx265 -crf 28 -preset medium -tag:v hvc1')
    expect(joined(info(), { preset: 'smaller', container: 'ts' })).toContain('-c:v libx265')
    expect(joined(info(), { preset: 'smaller', container: 'ts' })).not.toContain('hvc1') // the Apple tag is for MP4/MKV/MOV only
  })
  it.each([['webm'], ['avi'], ['wmv'], ['flv'], ['mpeg'], ['ogv'], ['3gp']])('"Smaller file" into %s is refused in plain words', (id) => {
    expect(() => build(info(), { preset: 'smaller', container: id as FormatId })).toThrow(ConvertPlanError)
    expect(() => build(info(), { preset: 'smaller', container: id as FormatId })).toThrow(/cannot hold H\.265.*Choose MP4, MKV, MOV or TS/)
  })
})

describe('errors and availability', () => {
  it('a file with no video is refused in plain words', () => {
    expect(() => build(info({ video: null }), { container: 'mp4' })).toThrow(/no video/)
  })
  it('a format this installation cannot make is refused in plain words, without naming components', () => {
    const caps = { encoders: new Set(['libx264', 'aac']), muxers: new Set(['mp4', 'matroska']) }
    expect(() => buildConvertArgs('a.mkv', src('vp8'), 'o', opts({ container: 'ogv' }), undefined, caps)).toThrow(/OGV is not available/)
    expect(() => buildConvertArgs('a.mkv', src('vp8'), 'o', opts({ container: 'ogv' }), undefined, caps)).not.toThrow(/lib|ffmpeg/i)
    expect(buildConvertArgs('a.mkv', src('vp8'), 'o', opts({ container: 'mp4' }), undefined, caps).mode).toBe('encode') // available formats are unaffected
  })
})

describe('the preview sample changes nothing but the time window, for every format', () => {
  it.each(FORMAT_IDS.map((id) => [id]))('%s', (id) => {
    const i = src('vp8'), o = opts({ container: id, preset: 'same' })
    const a = buildConvertArgs(i.path, i, 'out', o).args, b = buildConvertArgs(i.path, i, 'out', o, { startSec: 5, durationSec: 15 }).args
    expect(b.slice(0, 5)).toEqual(['-ss', '5.000', '-i', i.path, '-t']); expect(b.slice(6)).toEqual(a.slice(2))
  })
})
