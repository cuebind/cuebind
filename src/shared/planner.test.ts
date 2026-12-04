import { describe, expect, it } from 'vitest'
import { FORMATS, FORMAT_IDS, type FormatId } from './formats'
import { describePlan, needsResize, planConversion, resizedSize, summarizePlans, type PlanOptions } from './planner'
import type { MediaInfo } from './types'

type V = { codec: string; w?: number; h?: number; fps?: number }
interface Over { v?: V | null; audio?: { codec: string; channels?: number; lang?: string | null; isDefault?: boolean }[]; subs?: string[]; path?: string
  pix?: string; depth?: number; field?: string; transfer?: string; chapters?: number; pics?: number; attachments?: number }
const mk = (o: Over = {}): MediaInfo => {
  const v = o.v === null ? null : { codec: 'h264', w: 1920, h: 1080, fps: 25, ...o.v }
  const audio = (o.audio ?? [{ codec: 'aac', channels: 2 }]).map((a) => ({ codec: a.codec, language: a.lang ?? null, channels: a.channels ?? 2, bitrate: null }))
  return {
    path: o.path ?? 'C:\\v\\in file.mkv', container: 'matroska,webm', durationSec: 10, sizeBytes: 1, bitrate: 1,
    video: v ? { codec: v.codec, width: v.w!, height: v.h!, fps: v.fps! } : null,
    audio, subtitles: (o.subs ?? []).map((c, i) => ({ index: 10 + i, codec: c, language: null, title: null })),
    detail: {
      video: v ? { pixFmt: o.pix ?? 'yuv420p', bitDepth: o.depth ?? 8, fieldOrder: o.field ?? 'progressive', colorTransfer: o.transfer ?? null } : null,
      audio: (o.audio ?? [{ codec: 'aac' }]).map((a, i) => ({ sampleRate: 48000, channelLayout: null, isDefault: a.isDefault ?? i === 0 })),
      chapters: o.chapters ?? 0, attachedPics: o.pics ?? 0, attachments: o.attachments ?? 0
    }
  }
}
const same: PlanOptions = { preset: 'same', audio: 'auto', keepSubs: true }
const plan = (o: Over, t: FormatId, p: Partial<PlanOptions> = {}) => planConversion(mk(o), t, { ...same, ...p })

// Representative sources: [name, video, audio]
const SOURCES: [string, V, string][] = [
  ['H.264/AAC', { codec: 'h264' }, 'aac'], ['H.265/AC3', { codec: 'hevc' }, 'ac3'], ['VP9/Opus', { codec: 'vp9' }, 'opus'],
  ['MPEG-4/MP3', { codec: 'mpeg4' }, 'mp3'], ['MPEG-2/MP2', { codec: 'mpeg2video', fps: 25 }, 'mp2'], ['Theora/Vorbis', { codec: 'theora' }, 'vorbis'],
  ['VC-1/WMA', { codec: 'vc1' }, 'wmav2'], ['H.264/DTS', { codec: 'h264' }, 'dts']
]

describe('planner matrix: every source x every target', () => {
  for (const [name, v, a] of SOURCES) for (const t of FORMAT_IDS) {
    it(`${name} -> ${t}`, () => {
      const p = plan({ v, audio: [{ codec: a }] }, t)
      expect(p.error).toBeNull()
      const f = FORMATS[t]
      // Invariant 1: there is always video and audio in the plan.
      expect(p.video).not.toBeNull(); expect(p.audio).toHaveLength(1)
      // Invariant 2: copy iff the container holds the codec; otherwise the target's default encoder is used.
      const videoFits = !f.video || f.video.includes(v.codec)
      expect(p.video!.action).toBe(videoFits ? 'copy' : 'encode')
      if (!videoFits) expect(p.video!.encoder).toBe(f.defaultVideoEncoder)
      const audioFits = !f.audio || f.audio.some((x) => x === a || (x.endsWith('*') && a.startsWith(x.slice(0, -1))))
      expect(p.audio[0]!.action).toBe(audioFits ? 'copy' : 'encode')
      if (!audioFits) expect(p.audio[0]!.encoder).toBe(f.defaultAudioEncoder)
      // Invariant 3: fast means everything is copied.
      expect(p.speed).toBe(videoFits && audioFits ? 'fast' : 'slow')
      expect(describePlan(p).startsWith(p.speed === 'fast' ? 'Fast' : 'Slower')).toBe(true)
      // Invariant 4: nothing in the plain-language output names the engine.
      expect(JSON.stringify([p.video!.reason, p.audio[0]!.reason, p.warnings, describePlan(p)])).not.toMatch(/ffmpeg|ffprobe|libx26|libvpx|libmp3|libopus|remux|mux|stream copy/i)
    })
  }
})

describe('typical conversions from the brief', () => {
  it('H.264/AAC MKV to MP4 is a fast copy', () => {
    const p = plan({}, 'mp4'); expect(p.speed).toBe('fast'); expect(p.video!.action).toBe('copy'); expect(p.audio[0]!.action).toBe('copy')
    expect(describePlan(p)).toBe('Fast: no re-encoding'); expect(p.fileLevelSkip).toBeNull(); expect(p.warnings).toEqual([])
  })
  it('H.264/AAC to AVI copies the video (AVI may hold H.264) with a warning, and converts the audio to MP3', () => {
    const p = plan({}, 'avi'); expect(describePlan(p)).toBe('Slower: re-encodes audio to MP3')
    expect(p.video!.action).toBe('copy'); expect(p.warnings.join(' ')).toMatch(/H\.264 in AVI does not play on many older players/)
  })
  it('VP9/Opus to AVI re-encodes video to MPEG-4 with the XVID tag and audio to MP3', () => {
    const p = plan({ v: { codec: 'vp9' }, audio: [{ codec: 'opus' }] }, 'avi')
    expect(describePlan(p)).toBe('Slower: re-encodes video to MPEG-4 and audio to MP3')
    expect(p.video).toMatchObject({ encoder: 'mpeg4', pixFmt: 'yuv420p', tag: 'xvid' })
  })
  it('names the new codecs for WMV, FLV, MPEG, WebM and TS', () => {
    expect(describePlan(plan({}, 'wmv'))).toBe('Slower: re-encodes video to WMV 8 and audio to WMA')
    expect(describePlan(plan({}, 'flv'))).toBe('Fast: no re-encoding')
    expect(describePlan(plan({}, 'mpeg'))).toBe('Slower: re-encodes video to MPEG-2 and audio to MP2')
    expect(describePlan(plan({}, 'webm'))).toBe('Slower: re-encodes video to VP9 and audio to Opus')
    expect(describePlan(plan({}, 'ts'))).toBe('Fast: no re-encoding')
  })
  it('audio-only re-encoding is described as audio only', () => {
    expect(describePlan(plan({ audio: [{ codec: 'dts' }] }, 'mp4'))).toBe('Slower: re-encodes audio to AAC')
  })
  it('H.265 copied into MP4/MOV carries the Apple tag, in TS and MKV it does not', () => {
    expect(plan({ v: { codec: 'hevc' } }, 'mp4').video!.tag).toBe('hvc1'); expect(plan({ v: { codec: 'hevc' } }, 'mov').video!.tag).toBe('hvc1')
    expect(plan({ v: { codec: 'hevc' } }, 'mkv').video!.tag).toBeNull(); expect(plan({ v: { codec: 'hevc' } }, 'ts').video!.tag).toBeNull()
  })
  it('copy warnings: H.264 in AVI and MPEG-2 in MP4', () => {
    expect(plan({ v: { codec: 'vp9' } }, 'avi').warnings.join(' ')).not.toMatch(/older players/) // re-encoded to MPEG-4, nothing to warn about
    expect(plan({ v: { codec: 'mpeg2video' } }, 'mp4').warnings.join(' ')).toMatch(/MPEG-2 video in MP4/)
  })
})

describe('video re-encoding details', () => {
  it('forces even dimensions only when needed', () => {
    expect(plan({ v: { codec: 'vp8', w: 161, h: 91 } }, 'mp4').video!.scaleEven).toBe(true)
    expect(plan({ v: { codec: 'vp8', w: 160, h: 90 } }, 'mp4').video!.scaleEven).toBe(false)
    expect(plan({ v: { codec: 'vp8', w: 160, h: 91 } }, 'mp4').video!.scaleEven).toBe(true)
    expect(plan({ v: { codec: 'h264', w: 161, h: 91 } }, 'mp4').video!.scaleEven).toBe(false) // copied
  })
  it('converts 10-bit to 8-bit with a warning', () => {
    const p = plan({ v: { codec: 'hevc' }, depth: 10, pix: 'yuv420p10le' }, 'avi')
    expect(p.video).toMatchObject({ action: 'encode', pixFmt: 'yuv420p' }); expect(p.warnings.join(' ')).toMatch(/10-bit colours.*may look/)
  })
  it('warns about HDR specifically', () => {
    expect(plan({ v: { codec: 'hevc' }, depth: 10, transfer: 'smpte2084' }, 'avi').warnings.join(' ')).toMatch(/HDR colours.*flat/)
    expect(plan({ v: { codec: 'vp8' }, depth: 10, transfer: 'arib-std-b67' }, 'mp4').warnings.join(' ')).toMatch(/HDR/)
    expect(plan({ v: { codec: 'hevc' }, depth: 10, transfer: 'smpte2084' }, 'mkv').warnings).toEqual([]) // copied, colours untouched
  })
  it('does not warn about 10-bit when the video is copied', () => { expect(plan({ v: { codec: 'hevc' }, depth: 10 }, 'mkv').warnings).toEqual([]) })
  it('de-interlaces one frame per frame, only when re-encoding', () => {
    expect(plan({ v: { codec: 'mpeg2video' }, field: 'tt' }, 'avi').video!.deinterlace).toBe(true)
    expect(plan({ v: { codec: 'mpeg2video' }, field: 'bb' }, 'mp4').video!.deinterlace).toBe(false) // copied
    expect(plan({ v: { codec: 'mpeg2video' }, field: 'progressive' }, 'avi').video!.deinterlace).toBe(false)
  })
  it('normalises odd frame rates for MPEG only', () => {
    const p = plan({ v: { codec: 'h264', fps: 15 } }, 'mpeg')
    expect(p.video!.frameRate).toEqual({ num: 24000, den: 1001 }); expect(p.warnings.join(' ')).toMatch(/15 fps became 23.98 fps/)
    expect(plan({ v: { codec: 'h264', fps: 29.97 } }, 'mpeg').video!.frameRate).toBeNull()
    expect(plan({ v: { codec: 'h264', fps: 120 } }, 'mpeg').video!.frameRate).toEqual({ num: 60, den: 1 })
    expect(plan({ v: { codec: 'h264', fps: 15 } }, 'avi').video!.frameRate).toBeNull()
  })
  it('uses baseline H.264 for 3GP only', () => {
    expect(plan({ v: { codec: 'vp9' } }, '3gp').video).toMatchObject({ encoder: 'libx264', profile: 'baseline' })
    expect(plan({ v: { codec: 'vp9' } }, 'mp4').video!.profile).toBeNull()
  })
})

describe('audio', () => {
  it('down-mixes when the encoder cannot hold the channels, with a warning', () => {
    const p = plan({ audio: [{ codec: 'dts', channels: 6 }] }, 'avi')
    expect(p.audio[0]).toMatchObject({ encoder: 'libmp3lame', channels: 2 }); expect(p.warnings.join(' ')).toMatch(/6 channels.*mixed down to stereo/)
  })
  it('keeps 5.1 where the encoder allows it', () => {
    expect(plan({ audio: [{ codec: 'dts', channels: 6 }] }, 'mp4').audio[0]).toMatchObject({ encoder: 'aac', channels: null })
    expect(plan({ audio: [{ codec: 'dts', channels: 6 }] }, 'webm').audio[0]).toMatchObject({ encoder: 'libopus', channels: null })
    expect(plan({ audio: [{ codec: 'dts', channels: 8 }] }, 'mpeg').audio[0]!.channels).toBe(2)
  })
  it('keeps every audio track when the target holds several', () => {
    const p = plan({ audio: [{ codec: 'aac', lang: 'eng' }, { codec: 'ac3', lang: 'jpn' }, { codec: 'dts' }] }, 'mkv')
    expect(p.audio.map((a) => a.index)).toEqual([0, 1, 2]); expect(p.warnings).toEqual([])
  })
  it('keeps only the default track where the target holds one, and says so', () => {
    const p = plan({ audio: [{ codec: 'aac', isDefault: false }, { codec: 'aac', isDefault: true }, { codec: 'aac', isDefault: false }] }, 'flv')
    expect(p.audio.map((a) => a.index)).toEqual([1]); expect(p.warnings.join(' ')).toMatch(/holds one audio track.*2 others were left out.*MKV/)
    expect(p.dropped.join(' ')).toMatch(/2 audio tracks/)
  })
  it('falls back to the first track when none is flagged', () => {
    expect(plan({ audio: [{ codec: 'aac', isDefault: false }, { codec: 'aac', isDefault: false }] }, '3gp').audio.map((a) => a.index)).toEqual([0])
  })
  it('never drops the audio of a file that has some, and has none when the source has none', () => {
    for (const t of FORMAT_IDS) expect(plan({ audio: [{ codec: 'aac' }, { codec: 'ac3' }] }, t).audio.length).toBeGreaterThan(0)
    const p = plan({ v: { codec: 'vp8' }, audio: [] }, 'avi'); expect(p.audio).toEqual([]); expect(p.error).toBeNull(); expect(p.speed).toBe('slow')
    expect(plan({ audio: [] }, 'mp4').speed).toBe('fast')
  })
  it('"aac" mode converts everything to the target\'s own codec', () => {
    expect(plan({}, 'mp4', { audio: 'aac' }).audio[0]).toMatchObject({ action: 'encode', encoder: 'aac' })
    expect(plan({}, 'webm', { audio: 'aac', }).audio[0]!.encoder).toBe('libopus')
    expect(plan({}, 'avi', { audio: 'aac' }).audio[0]!.encoder).toBe('libmp3lame')
    expect(plan({}, 'mkv', { audio: 'aac' }).audio[0]!.encoder).toBe('aac')
  })
  it('"copy" mode never produces an unplayable stream: incompatible audio is still converted', () => {
    expect(plan({ audio: [{ codec: 'dts' }] }, 'mp4', { audio: 'copy' }).audio[0]!.action).toBe('encode')
  })
})

describe('subtitles', () => {
  it('MKV keeps everything and turns mov_text into SRT', () => {
    const p = plan({ subs: ['ass', 'hdmv_pgs_subtitle', 'mov_text'] }, 'mkv')
    expect(p.subtitles.map((s) => [s.action, s.codec])).toEqual([['copy', 'ass'], ['copy', 'hdmv_pgs_subtitle'], ['convert', 'srt']])
    expect(p.keepAttachments).toBe(true) // fonts travel with kept subtitles (as in 0.3)
    expect(plan({ subs: [] }, 'mkv').keepAttachments).toBe(false)
  })
  it('MP4 and MOV convert text to mov_text and drop pictures with a warning', () => {
    for (const t of ['mp4', 'mov'] as const) {
      const p = plan({ subs: ['subrip', 'mov_text', 'hdmv_pgs_subtitle', 'dvd_subtitle'] }, t)
      expect(p.subtitles.map((s) => s.action)).toEqual(['convert', 'copy', 'drop', 'drop'])
      expect(p.warnings.join(' ')).toMatch(/2 picture-based subtitle tracks cannot be converted for .*left out\. Choose MKV to keep them\./)
    }
  })
  it('WebM converts text to WebVTT', () => {
    const p = plan({ v: { codec: 'vp9' }, audio: [{ codec: 'opus' }], subs: ['subrip', 'webvtt', 'ass'] }, 'webm')
    expect(p.subtitles.map((s) => [s.action, s.codec])).toEqual([['convert', 'webvtt'], ['copy', 'webvtt'], ['convert', 'webvtt']])
    expect(p.warnings.join(' ')).toMatch(/Styled subtitles/); expect(p.speed).toBe('fast')
  })
  it.each((['avi', 'wmv', 'flv', 'mpeg', 'ts', 'ogv', '3gp'] as const).map((t) => [t]))('%s drops subtitles and names the count', (t) => {
    const p = plan({ subs: ['subrip', 'ass'] }, t)
    expect(p.subtitles.every((s) => s.action === 'drop')).toBe(true); expect(p.warnings.join(' ')).toMatch(/2 subtitle tracks were left out\. Choose MKV to keep them\./)
    expect(p.dropped.join(' ')).toMatch(/2 subtitle tracks/)
  })
  it('singular wording for one track', () => { expect(plan({ subs: ['subrip'] }, 'avi').warnings.join(' ')).toMatch(/1 subtitle track was left out/) })
  it('switching subtitles off drops them without a warning', () => {
    const p = plan({ subs: ['subrip'] }, 'mp4', { keepSubs: false }); expect(p.subtitles[0]!.action).toBe('drop'); expect(p.warnings).toEqual([])
  })
})

describe('chapters, cover art, fonts', () => {
  it('warns when chapters cannot be kept, stays quiet when they can', () => {
    expect(plan({ chapters: 3 }, 'avi').warnings.join(' ')).toMatch(/chapters/)
    expect(plan({ chapters: 3 }, 'mp4').warnings).toEqual([]); expect(plan({ chapters: 3 }, 'mp4').keepChapters).toBe(true)
  })
  it('cover art is not the video and is reported as left out', () => {
    expect(plan({ pics: 1 }, 'mp4').dropped).toContain('cover picture')
  })
  it('fonts are left out outside MKV', () => { expect(plan({ subs: ['ass'], attachments: 2 }, 'mp4').dropped).toContain('attached files (fonts)') })
})

describe('presets', () => {
  it('smaller: H.265 re-encode, only for formats that hold H.265', () => {
    for (const t of ['mp4', 'mkv', 'mov', 'ts'] as const) {
      const p = plan({ v: { codec: 'hevc' } }, t, { preset: 'smaller' })
      expect(p.error).toBeNull(); expect(p.video).toMatchObject({ action: 'encode', encoder: 'libx265', pixFmt: null }); expect(p.speed).toBe('slow')
    }
    for (const t of ['webm', 'avi', 'wmv', 'flv', 'mpeg', 'ogv', '3gp'] as const) expect(plan({}, t, { preset: 'smaller' }).error).toMatch(/cannot hold H\.265/)
  })
  it('smaller keeps today\'s hvc1 tag, but not in TS', () => {
    expect(plan({}, 'mkv', { preset: 'smaller' }).video!.tag).toBe('hvc1'); expect(plan({}, 'ts', { preset: 'smaller' }).video!.tag).toBeNull()
  })
})

describe('file-level skip', () => {
  it('skips only when the container already is the target and nothing changes', () => {
    expect(plan({ path: 'a.mp4' }, 'mp4').fileLevelSkip).toBe('Already in this format')
    expect(plan({ path: 'a.mkv' }, 'mp4').fileLevelSkip).toBeNull()
    expect(plan({ path: 'a.mov' }, 'mp4').fileLevelSkip).toBeNull()   // a MOV is not an MP4
    expect(plan({ path: 'a.avi', v: { codec: 'mpeg4' }, audio: [{ codec: 'mp3' }] }, 'avi').fileLevelSkip).toBe('Already in this format')
  })
  it('does not skip when a stream needs work, or something is dropped', () => {
    expect(plan({ path: 'a.mp4', audio: [{ codec: 'dts' }] }, 'mp4').fileLevelSkip).toBeNull()
    expect(plan({ path: 'a.mp4', subs: ['hdmv_pgs_subtitle'] }, 'mp4').fileLevelSkip).toBeNull()
    expect(plan({ path: 'a.mp4', subs: ['subrip'] }, 'mp4').fileLevelSkip).toBeNull()
  })
  it('only applies to the same-quality goal', () => { expect(plan({ path: 'a.mp4', v: { codec: 'hevc' } }, 'mp4', { preset: 'smaller' }).fileLevelSkip).toBeNull() })
})

describe('errors and edge cases', () => {
  it('a file without video gets a friendly error', () => {
    for (const preset of ['same', 'smaller'] as const) expect(plan({ v: null }, 'mp4', { preset }).error).toBe('This file has no video, so there is nothing to convert.')
  })
  it('unknown extra detail is tolerated (files probed by an older version)', () => {
    const info = mk(); delete info.detail
    expect(planConversion(info, 'avi', same).error).toBeNull()
  })
  it('unknown video size still gets a size-safe plan', () => {
    const info = mk({ v: { codec: 'vp8' } }); info.video!.width = null; info.video!.height = null
    expect(planConversion(info, 'mp4', same).video!.scaleEven).toBe(true)
  })
  it('a build that lacks a needed component gives a plain error and names no engine', () => {
    const build = { encoders: new Set(['aac', 'libx264']), muxers: new Set(['mp4']) }
    const p = plan({ v: { codec: 'vp8' } }, 'ogv', { build }); expect(p.error).toBe('OGV is not available: this installation is missing a component it needs.')
    expect(plan({}, 'mp4', { build }).error).toBeNull()
    expect(plan({ v: { codec: 'vp8' } }, 'mp4', { build: { encoders: new Set(['aac']), muxers: new Set(['mp4']) } }).error).toMatch(/missing a component/)
  })
})

describe('summary line', () => {
  it('counts fast and re-encoded files', () => {
    const ps = [plan({}, 'mp4'), plan({}, 'mp4'), plan({}, 'avi')]
    expect(summarizePlans(ps)).toBe('3 files: 2 fast, 1 re-encoded')
    expect(summarizePlans([plan({}, 'mp4')])).toBe('1 file: 1 fast, 0 re-encoded')
    expect(summarizePlans([plan({}, 'mp4'), plan({ v: null }, 'mp4')])).toBe('2 files: 1 fast, 0 re-encoded, 1 cannot be converted')
  })
})

describe('resolution cap (maxHeight)', () => {
  const big = { v: { codec: 'h264', w: 1920, h: 1080 } }
  it('Keep original changes nothing', () => {
    for (const m of [undefined, null]) {
      const p = plan(big, 'mp4', { maxHeight: m })
      expect(p.video).toMatchObject({ action: 'copy', resizeTo: null }); expect(p.speed).toBe('fast')
    }
  })
  it('Same quality: a video that would be copied is re-encoded when the cap is smaller than its short side', () => {
    const p = plan(big, 'mp4', { maxHeight: 720 })
    expect(p.video).toMatchObject({ action: 'encode', encoder: 'libx264', resizeTo: 720, scaleEven: false, reason: 'Resized to 720p' })
    expect(p.speed).toBe('slow'); expect(p.fileLevelSkip).toBeNull(); expect(describePlan(p)).toBe('Slower: re-encodes video to H.264, resized to 720p')
  })
  it('even a file already in this format is no longer \"already fine\"', () => {
    expect(plan({ ...big, path: 'C:\\v\\a.mp4' }, 'mp4').fileLevelSkip).toBe('Already in this format')
    expect(plan({ ...big, path: 'C:\\v\\a.mp4' }, 'mp4', { maxHeight: 480 }).fileLevelSkip).toBeNull()
  })
  it('a source at or under the cap is unaffected, with no extra note', () => {
    for (const h of [720, 480]) {
      const p = plan({ v: { codec: 'h264', w: 1280, h: 720 } }, 'mp4', { maxHeight: (h === 720 ? 720 : 1080) as 720 | 1080 })
      expect(p.video).toMatchObject({ action: 'copy', resizeTo: null }); expect(p.speed).toBe('fast'); expect(p.warnings).toEqual([])
    }
    expect(plan({ v: { codec: 'h264', w: 1280, h: 720 } }, 'mp4', { maxHeight: 1080 }).video?.resizeTo).toBeNull()
  })
  it('limits the SHORTER side: portrait 1080x1920 is \"1080p\" and is left alone; 1080x1920 at 720 is shrunk', () => {
    const portrait = { v: { codec: 'h264', w: 1080, h: 1920 } }
    expect(plan(portrait, 'mp4', { maxHeight: 1080 }).video).toMatchObject({ action: 'copy', resizeTo: null })
    expect(plan(portrait, 'mp4', { maxHeight: 720 }).video).toMatchObject({ action: 'encode', resizeTo: 720 })
  })
  it('replaces the even-size fix when it resizes, and keeps it when it does not', () => {
    expect(plan({ v: { codec: 'vp8', w: 1921, h: 1081 } }, 'mp4', { maxHeight: 720 }).video).toMatchObject({ scaleEven: false, resizeTo: 720 })
    expect(plan({ v: { codec: 'vp8', w: 641, h: 361 } }, 'mp4', { maxHeight: 720 }).video).toMatchObject({ scaleEven: true, resizeTo: null })
  })
  it('Smaller file (H.265) keeps its reason and also resizes', () => {
    const p = plan({ v: { codec: 'hevc', w: 3840, h: 2160 } }, 'mkv', { preset: 'smaller', maxHeight: 1080 })
    expect(p.video).toMatchObject({ action: 'encode', encoder: 'libx265', resizeTo: 1080 }); expect(describePlan(p)).toContain('resized to 1080p')
  })
  it('unknown picture size: nothing can be decided, so the video is not forced to re-encode', () => {
    const i = mk(big); i.video = { codec: 'h264', width: null, height: null, fps: 25 }
    expect(needsResize(i, 480)).toBe(false); expect(planConversion(i, 'mp4', { ...same, maxHeight: 480 }).video?.action).toBe('copy')
  })
  it('an unavailable encoder still gives the plain error', () => {
    const caps = { muxers: new Set(['mp4']), encoders: new Set(['aac']) }
    expect(plan(big, 'mp4', { maxHeight: 720, build: caps }).error).toContain('not available')
  })
  it('HDR/10-bit rules are unchanged: a resize into H.264 still warns', () => {
    expect(plan({ ...big, depth: 10, transfer: 'smpte2084' }, 'mp4', { maxHeight: 720 }).warnings.join(' ')).toContain('HDR')
  })
})

describe('resizedSize / needsResize', () => {
  it('shrinks the shorter side to the cap and keeps the shape, even numbers', () => {
    expect(resizedSize(1920, 1080, 720)).toEqual({ width: 1280, height: 720 })
    expect(resizedSize(3840, 2160, 1080)).toEqual({ width: 1920, height: 1080 })
    expect(resizedSize(1080, 1920, 720)).toEqual({ width: 720, height: 1280 })
    expect(resizedSize(1920, 800, 480)).toEqual({ width: 1152, height: 480 }) // 2.4:1 film
    expect(resizedSize(1000, 1000, 480)).toEqual({ width: 480, height: 480 })
  })
  it('never enlarges', () => {
    expect(resizedSize(1280, 720, 1080)).toEqual({ width: 1280, height: 720 }); expect(resizedSize(640, 360, 360 as never)).toEqual({ width: 640, height: 360 })
    expect(resizedSize(1920, 1080, null)).toEqual({ width: 1920, height: 1080 })
  })
  it('needsResize', () => {
    expect(needsResize(mk({}), 1080)).toBe(false); expect(needsResize(mk({}), 720)).toBe(true); expect(needsResize(mk({}), null)).toBe(false)
  })
})
