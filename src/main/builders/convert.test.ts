import { describe, expect, it } from 'vitest'
import type { ConvertOptions, MediaInfo } from '@shared/types'
import { VIDEO_KBPS } from '@shared/bitrate'
import { CONTAINER_OVERHEAD_KBPS, mbToBytes } from '@shared/targetSize'
import { ConvertPlanError, buildConvertArgs, resizeScale } from './convert'

const info = (over: Partial<MediaInfo> = {}): MediaInfo => ({
  path: 'C:\\v\\in file.mkv', container: 'matroska,webm', durationSec: 10, sizeBytes: 1000, bitrate: 1,
  video: { codec: 'h264', width: 1920, height: 1080, fps: 24 }, audio: [{ codec: 'aac', language: 'eng', channels: 2, bitrate: null }], subtitles: [], ...over
})
const opts = (o: Partial<ConvertOptions> = {}): ConvertOptions => ({ preset: 'smaller', container: 'mkv', rateMode: 'crf', crf: 28, videoKbps: 2500, targetMB: 25, audioKbps: 192, speed: 'medium', audio: 'auto', keepSubs: true, maxHeight: null, ...o })
const run = (i: MediaInfo, o: ConvertOptions) => buildConvertArgs(i.path, i, 'out', o)

describe('smaller (H.265)', () => {
  it('uses the spec command and copies compatible audio', () => {
    const b = run(info(), opts())
    expect(b.args).toEqual(expect.arrayContaining(['-c:v', 'libx265', '-crf', '28', '-preset', 'medium', '-tag:v', 'hvc1', '-c:a', 'copy']))
    expect(b.mode).toBe('encode'); expect(b.suffix).toBe('_h265')
  })
  it('honours advanced crf and speed', () => {
    expect(run(info(), opts({ crf: 22, speed: 'slow' })).args.join(' ')).toContain('-crf 22 -preset slow')
  })
  it('converts audio MP4 cannot hold, with a warning', () => {
    const b = run(info({ audio: [{ codec: 'dts', language: null, channels: 6, bitrate: null }] }), opts({ container: 'mp4' }))
    expect(b.args.join(' ')).toContain('-c:a:0 aac -b:a:0 192k'); expect(b.warnings).toHaveLength(1)
  })
  it('leaves audio alone in MKV', () => {
    expect(run(info({ audio: [{ codec: 'dts', language: null, channels: 6, bitrate: null }] }), opts()).args.join(' ')).not.toContain('-c:a:0')
  })
})

describe('same quality', () => {
  it('stream-copies video when the codec fits the container', () => {
    const b = run(info(), opts({ preset: 'same', container: 'mp4' }))
    expect(b.mode).toBe('copy'); expect(b.args).toEqual(expect.arrayContaining(['-c:v', 'copy', '-movflags', '+faststart']))
    expect(b.args).not.toContain('libx264')
  })
  it('re-encodes with x264 when the codec does not fit', () => {
    const b = run(info({ video: { codec: 'vp8', width: 1, height: 1, fps: 1 } }), opts({ preset: 'same', container: 'mp4', crf: 18 }))
    expect(b.mode).toBe('encode'); expect(b.args.join(' ')).toContain('-c:v libx264 -crf 18')
  })
  it('uses opus for webm audio fallback', () => {
    const b = run(info({ video: { codec: 'vp9', width: 1, height: 1, fps: 1 } }), opts({ preset: 'same', container: 'webm' }))
    expect(b.args.join(' ')).toContain('-c:a:0 libopus')
  })
})

describe('webm', () => {
  it('refuses H.265 (WebM cannot hold it), with a plain message', () => {
    expect(() => run(info(), opts({ preset: 'smaller', container: 'webm' }))).toThrow(/WebM cannot hold H\.265/)
  })
  it('re-encodes to VP9 + Opus when the source does not fit (0.3 refused this; since 0.4 it just works)', () => {
    const b = run(info(), opts({ preset: 'same', container: 'webm', crf: 30 }))
    expect(b.mode).toBe('encode'); expect(b.container).toBe('webm')
    expect(b.args.join(' ')).toContain('-c:v libvpx-vp9 -crf 30 -b:v 0')
    expect(b.args.join(' ')).toContain('-c:a:0 libopus')
  })
})

describe('subtitle handling', () => {
  const subs = [{ index: 2, codec: 'subrip', language: 'eng', title: null }, { index: 3, codec: 'hdmv_pgs_subtitle', language: 'eng', title: null }, { index: 4, codec: 'mov_text', language: 'spa', title: null }]
  it('mp4 keeps text tracks only, as mov_text, and warns', () => {
    const b = run(info({ subtitles: subs }), opts({ container: 'mp4' }))
    const s = b.args.join(' ')
    expect(s).toContain('-map 0:2'); expect(s).toContain('-map 0:4'); expect(s).not.toContain('-map 0:3')
    expect(s).toContain('-c:s mov_text'); expect(b.warnings.some((w) => /1 picture-based subtitle track/.test(w))).toBe(true)
  })
  it('mkv keeps all tracks and turns mov_text into srt', () => {
    const s = run(info({ subtitles: subs }), opts()).args.join(' ')
    expect(s).toContain('-map 0:3'); expect(s).toContain('-c:s:2 srt'); expect(s).toContain('-map 0:t?')
  })
  it('drops everything when keepSubs is off', () => {
    expect(run(info({ subtitles: subs }), opts({ keepSubs: false })).args.join(' ')).not.toContain('-c:s')
  })
})

describe('target bitrate', () => {
  const joined = (i: MediaInfo, o: ConvertOptions) => run(i, o).args.join(' ')
  it('uses -b:v instead of -crf for H.265', () => {
    const s = joined(info(), opts({ rateMode: 'bitrate', videoKbps: 4000 }))
    expect(s).toContain('-c:v libx265 -b:v 4000k -preset medium')
    expect(s).not.toContain('-crf')
  })
  it('applies to x264 fallback re-encodes too', () => {
    const vp8 = info({ video: { codec: 'vp8', width: 1, height: 1, fps: 1 } })
    expect(joined(vp8, opts({ preset: 'same', container: 'mp4', rateMode: 'bitrate', videoKbps: 3000 }))).toContain('-c:v libx264 -b:v 3000k')
  })
  it('keeps CRF as the default mode', () => {
    expect(joined(info(), opts({ videoKbps: 9999 }))).toContain('-crf 28')
  })
  it('does nothing when the video is only copied', () => {
    const s = joined(info(), opts({ preset: 'same', container: 'mp4', rateMode: 'bitrate', videoKbps: 500 }))
    expect(s).toContain('-c:v copy'); expect(s).not.toContain('-b:v')
  })
  it('clamps silly values before they reach ffmpeg', () => {
    expect(joined(info(), opts({ rateMode: 'bitrate', videoKbps: 5 }))).toContain('-b:v 200k')
    expect(joined(info(), opts({ rateMode: 'bitrate', videoKbps: 9_999_999 }))).toContain('-b:v 50000k')
    expect(joined(info(), opts({ rateMode: 'bitrate', videoKbps: NaN }))).toContain('-b:v 2500k')
  })
  it('uses the chosen audio bitrate wherever audio is converted', () => {
    const dts = info({ audio: [{ codec: 'dts', language: null, channels: 6, bitrate: null }] })
    expect(joined(dts, opts({ container: 'mp4', audioKbps: 256 }))).toContain('-c:a:0 aac -b:a:0 256k')
    expect(joined(info(), opts({ audio: 'aac', audioKbps: 96 }))).toContain('-c:a aac -b:a 96k')
  })
})

describe('target file size', () => {
  // 100 s of video with one AAC track of exactly 128 kbit/s: 25 MB = 2000 kbit/s, 5% under = 1900, minus audio and container.
  const clip = (over: Partial<MediaInfo> = {}) => info({ durationSec: 100, audio: [{ codec: 'aac', language: 'eng', channels: 2, bitrate: 128_000 }], ...over })
  const size = (o: Partial<ConvertOptions> = {}) => opts({ rateMode: 'size', targetMB: 25, ...o })
  const joined = (i: MediaInfo, o: ConvertOptions) => run(i, o).args.join(' ')
  const kbpsIn = (args: string[]) => Number(/^(\d+)k$/.exec(args[args.indexOf('-b:v') + 1] ?? '')?.[1])

  it('works out the bitrate of this file from its length and asks for it as an average bitrate', () => {
    const b = run(clip(), size())
    expect(b.args.join(' ')).toContain(`-c:v libx265 -b:v ${1900 - 128 - CONTAINER_OVERHEAD_KBPS}k -preset medium`)
    expect(b.args).not.toContain('-crf'); expect(b.videoKbps).toBe(1764); expect(b.mode).toBe('encode')
  })
  it('every file in a batch gets its own bitrate', () => {
    expect(kbpsIn(run(clip({ durationSec: 100 }), size()).args)).toBeGreaterThan(kbpsIn(run(clip({ durationSec: 200 }), size()).args))
  })
  it('ignores the Target bitrate field in size mode, and the wanted size in the other modes', () => {
    expect(run(clip(), size({ videoKbps: 9000 })).videoKbps).toBe(1764)
    expect(joined(clip(), opts({ rateMode: 'bitrate', targetMB: 1, videoKbps: 4000 }))).toContain('-b:v 4000k')
    expect(joined(clip(), opts({ rateMode: 'crf', targetMB: 1 }))).toContain('-crf 28')
  })
  it('a bigger target gives a bigger bitrate', () => {
    expect(kbpsIn(run(clip(), size({ targetMB: 50 })).args)).toBeGreaterThan(kbpsIn(run(clip(), size({ targetMB: 25 })).args))
  })
  it('takes copied audio off at its real bit rate and converted audio at the chosen bitrate', () => {
    expect(run(clip(), size({ audioKbps: 320 })).videoKbps).toBe(1764) // AAC fits MKV: copied at 128, the audio setting does not matter
    expect(run(clip(), size({ audio: 'aac', audioKbps: 96 })).videoKbps).toBe(1900 - 96 - CONTAINER_OVERHEAD_KBPS)
    const surround = clip({ audio: [{ codec: 'ac3', language: null, channels: 6, bitrate: 448_000 }] })
    expect(run(surround, size()).videoKbps).toBe(1900 - 448 - CONTAINER_OVERHEAD_KBPS)
  })
  it('estimates a copied track whose bit rate the file does not give', () => {
    const noRate = clip({ audio: [{ codec: 'ac3', language: null, channels: 6, bitrate: null }] })
    expect(run(noRate, size()).videoKbps).toBe(1900 - 422 - CONTAINER_OVERHEAD_KBPS) // a 5.1 AC-3 track is about 422 kbit/s
  })
  it('works for the encoders that are not H.265, and for formats that convert the video', () => {
    const vp8 = clip({ video: { codec: 'vp8', width: 1, height: 1, fps: 1 } })
    expect(joined(vp8, size({ preset: 'same', container: 'mp4' }))).toContain('-c:v libx264 -b:v')
    expect(joined(clip(), size({ preset: 'same', container: 'webm' }))).toContain('-c:v libvpx-vp9 -b:v') // H.264 does not fit WebM
    expect(joined(clip(), size({ preset: 'same', container: 'webm' }))).not.toContain('-crf')
  })
  it('the Preview sample uses the bitrate of the WHOLE file, not of the 15 s it encodes', () => {
    const whole = run(clip(), size()), sample = buildConvertArgs(clip().path, clip(), 'out', size(), { startSec: 40, durationSec: 15 })
    expect(kbpsIn(sample.args)).toBe(kbpsIn(whole.args)); expect(sample.videoKbps).toBe(whole.videoKbps)
  })
  it('a file the target does not reach: still encoded at the minimum, with a plain warning that says what to expect', () => {
    // 8 MB over 2 hours cannot be done at a watchable quality.
    const long = clip({ durationSec: 7200 })
    const b = run(long, size({ targetMB: 8 }))
    expect(b.args.join(' ')).toContain(`-b:v ${VIDEO_KBPS.min}k`); expect(b.videoKbps).toBe(VIDEO_KBPS.min)
    const w = b.warnings.find((x) => /Too long for 8 MB/.test(x))
    expect(w).toBeDefined()
    expect(w).toContain('at a watchable quality. The result will be about ')
    const expectedBytes = Math.round((7200 * (VIDEO_KBPS.min + 128 + CONTAINER_OVERHEAD_KBPS) * 1000) / 8) // 200 kbit/s video + audio + container
    expect(expectedBytes).toBeGreaterThan(mbToBytes(8))
    expect(w).toContain('about 302.4 MB.') // 7200 s at 336 kbit/s: far over the 8 MB that was asked for
  })
  it('does not warn when the target is reachable', () => { expect(run(clip(), size()).warnings.filter((w) => /Too long/.test(w))).toEqual([]) })
  it('refuses an unknown length instead of guessing a bitrate', () => {
    for (const durationSec of [null, 0]) {
      expect(() => run(clip({ durationSec }), size())).toThrow(ConvertPlanError)
      expect(() => run(clip({ durationSec }), size())).toThrow('Cannot work out a bitrate because the length is unknown.')
    }
  })
  it('does nothing for a file whose video is only copied, even when its length is unknown', () => {
    const b = run(clip({ durationSec: null }), size({ preset: 'same', container: 'mp4' }))
    expect(b.mode).toBe('copy'); expect(b.args).toEqual(expect.arrayContaining(['-c:v', 'copy'])); expect(b.args).not.toContain('-b:v'); expect(b.videoKbps).toBeNull()
    expect(b.warnings.filter((w) => /Too long/.test(w))).toEqual([])
  })
  it('reports the bitrate used (for {bitrate} in file names) in the bitrate modes, and none for quality or copy', () => {
    expect(run(clip(), size()).videoKbps).toBe(1764)
    expect(run(clip(), opts({ rateMode: 'bitrate', videoKbps: 3000 })).videoKbps).toBe(3000)
    expect(run(clip(), opts({ rateMode: 'bitrate', videoKbps: 5 })).videoKbps).toBe(VIDEO_KBPS.min) // the clamped value that really is used
    expect(run(clip(), opts()).videoKbps).toBeNull()
    expect(run(clip(), opts({ preset: 'same', container: 'mp4', rateMode: 'bitrate' })).videoKbps).toBeNull()
  })
  it('a very big target is limited to the highest bitrate', () => { expect(run(clip({ durationSec: 10 }), size({ targetMB: 100_000 })).videoKbps).toBe(VIDEO_KBPS.max) })
  it('every argument except the bitrate is what Target bitrate would have built', () => {
    const a = run(clip(), size()).args, b = run(clip(), opts({ rateMode: 'bitrate', videoKbps: 1764 })).args
    expect(a).toEqual(b)
  })
})

describe('sample (test-encode preview)', () => {
  const sample = { startSec: 40, durationSec: 15 }
  const plain = (o: Partial<ConvertOptions> = {}, i = info()) => buildConvertArgs(i.path, i, 'out', opts(o))
  const withSample = (o: Partial<ConvertOptions> = {}, i = info()) => buildConvertArgs(i.path, i, 'out', opts(o), sample)

  it('adds only a seek before the input and a duration limit; every other argument is identical', () => {
    for (const o of [{}, { rateMode: 'bitrate' as const }, { preset: 'same' as const, container: 'mp4' as const, crf: 18 }, { speed: 'slow' as const, audio: 'aac' as const }]) {
      const i = info({ video: { codec: o.preset === 'same' ? 'vp8' : 'h264', width: 1920, height: 1080, fps: 24 } })
      const a = plain(o, i).args, b = withSample(o, i).args
      expect(b.slice(0, 5)).toEqual(['-ss', '40.000', '-i', i.path, '-t'])
      expect(b[5]).toBe('15.000')
      expect(b.slice(6)).toEqual(a.slice(2)) // everything after the input is the same as the real job
    }
  })
  it('the same build otherwise: mode, container, suffix, warnings', () => {
    const a = plain({ container: 'mp4' }, info({ audio: [{ codec: 'dts', language: null, channels: 6, bitrate: null }] })), b = withSample({ container: 'mp4' }, info({ audio: [{ codec: 'dts', language: null, channels: 6, bitrate: null }] }))
    expect({ ...b, args: [] }).toEqual({ ...a, args: [] })
  })
  it('seek comes before the input, the limit after it', () => {
    const a = withSample().args
    expect(a.indexOf('-ss')).toBeLessThan(a.indexOf('-i')); expect(a.indexOf('-t')).toBeGreaterThan(a.indexOf('-i'))
  })
  it('without a sample nothing changed', () => { expect(plain().args.slice(0, 2)).toEqual(['-i', info().path]) })
})

describe('willReencodeVideo agrees with the builder', () => {
  it('for every preset, container and a mix of codecs', async () => {
    const { willReencodeVideo } = await import('@shared/compat')
    for (const codec of ['h264', 'hevc', 'vp8', 'vp9', 'av1', 'mpeg4']) for (const preset of ['smaller', 'same'] as const) for (const container of ['mkv', 'mp4', 'webm'] as const) {
      const i = info({ video: { codec, width: 10, height: 10, fps: 24 } })
      let mode: string
      try { mode = buildConvertArgs(i.path, i, 'o', opts({ preset, container })).mode } catch { continue } // combinations the builder refuses
      expect(willReencodeVideo(i, preset, container), `${codec}/${preset}/${container}`).toBe(mode === 'encode')
    }
  })
})

describe('MPEG program stream inputs (.mpg, .mpeg, .vob)', () => {
  it('ask the reader to generate timestamps, before the input, in normal and sample (preview) commands', () => {
    const i = info({ path: 'D:\\DVD\\VTS 01 1.VOB', container: 'mpeg', video: { codec: 'mpeg2video', width: 720, height: 576, fps: 25 } })
    const a = buildConvertArgs(i.path, i, 'out', opts({ preset: 'same', container: 'mkv' })).args
    expect(a.slice(a.indexOf('-fflags'), a.indexOf('-fflags') + 2)).toEqual(['-fflags', '+genpts'])
    expect(a.indexOf('-fflags')).toBeLessThan(a.indexOf('-i'))
    const p = buildConvertArgs(i.path, i, 'out', opts({ preset: 'same', container: 'mkv' }), { startSec: 1, durationSec: 5 }).args
    expect(p.indexOf('-fflags')).toBeLessThan(p.indexOf('-ss'))
  })
  it('add nothing for any other input, so existing command lines are unchanged', () => {
    expect(run(info(), opts()).args).not.toContain('-fflags')
    expect(run(info(), opts()).args.slice(0, 2)).toEqual(['-i', 'C:\\v\\in file.mkv'])
  })
})

describe('resolution (maxHeight)', () => {
  const FILTER = (h: number) => `scale=w='if(gt(iw,ih),-2,min(iw,${h}))':h='if(gt(iw,ih),min(ih,${h}),-2)'`
  const vf = (a: string[]) => a[a.indexOf('-vf') + 1]
  it('adds the exact short-side scale filter, and does not enlarge', () => {
    expect(vf(run(info(), opts({ maxHeight: 720 })).args)).toBe(FILTER(720))
    expect(vf(run(info(), opts({ maxHeight: 480 })).args)).toBe(FILTER(480))
    expect(resizeScale(1080)).toBe(FILTER(1080))
  })
  it('Keep original adds no filter; a source already at or under the cap adds none either', () => {
    expect(run(info(), opts()).args).not.toContain('-vf')
    expect(run(info({ video: { codec: 'h264', width: 1280, height: 720, fps: 24 } }), opts({ maxHeight: 1080 })).args).not.toContain('-vf')
    expect(run(info({ video: { codec: 'h264', width: 1080, height: 1920, fps: 24 } }), opts({ maxHeight: 1080 })).args).not.toContain('-vf')
  })
  it('replaces the even-size filter instead of adding to it', () => {
    const a = run(info({ video: { codec: 'h264', width: 1921, height: 1081, fps: 24 } }), opts({ maxHeight: 720 })).args
    expect(vf(a)).toBe(FILTER(720)); expect(a.join(' ')).not.toContain('trunc(iw/2)')
  })
  it('keeps the order: de-interlace, frame rate, scale', () => {
    const i = info({ video: { codec: 'h264', width: 1920, height: 1080, fps: 15 }, detail: { video: { pixFmt: 'yuv420p', bitDepth: 8, fieldOrder: 'tt', colorTransfer: null }, audio: [{ sampleRate: 48000, channelLayout: null, isDefault: true }], chapters: 0, attachedPics: 0, attachments: 0 } })
    const f = vf(buildConvertArgs(i.path, i, 'out.mpg', opts({ preset: 'same', container: 'mpeg', maxHeight: 480 })).args)!
    expect(f.indexOf('yadif')).toBeGreaterThanOrEqual(0); expect(f.indexOf('yadif')).toBeLessThan(f.indexOf('fps=')); expect(f.indexOf('fps=')).toBeLessThan(f.indexOf('scale='))
  })
  it('turns a copy into a re-encode under Same quality', () => {
    const b = run(info(), opts({ preset: 'same', container: 'mp4', maxHeight: 720 }))
    expect(b.mode).toBe('encode'); expect(b.args[b.args.indexOf('-c:v') + 1]).toBe('libx264')
    expect(b.warnings[0]).toContain('Resized to 720p')
  })
  it('Smaller file also resizes, and the filter comes after the encoder settings', () => {
    const a = run(info(), opts({ maxHeight: 720 })).args
    expect(a.indexOf('-vf')).toBeGreaterThan(a.indexOf('libx265'))
  })
})
