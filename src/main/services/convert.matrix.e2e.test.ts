// End-to-end matrix: tiny generated clips (2 s, 160x90) are converted to the output formats with the real command builder and a real
// FFmpeg. Every output must decode completely without errors. Skipped automatically when the binaries are missing.
// Default: a representative subset (fast). CUEBIND_E2E_FULL=1 runs every source into every format.
// Uses resources/bin/*.exe, or set FFMPEG_PATH and FFPROBE_PATH.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FORMATS, FORMAT_IDS, MPEG_RATES, VIDEO_ENCODERS, AUDIO_ENCODERS, formatHoldsAudio, formatHoldsVideo, parseEncoderNames, parseMuxerNames, type FormatId } from '@shared/formats'
import type { ConvertOptions, MediaInfo } from '@shared/types'
import { ConvertPlanError, buildConvertArgs } from '../builders/convert'
import { buildFullArgs } from './command'
import { probeFile } from './ffprobe'
import { JobQueue } from './queue'
import { runFfmpeg } from './runner'

const ffmpeg = process.env['FFMPEG_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
const ffprobe = process.env['FFPROBE_PATH'] ?? join(process.cwd(), 'resources', 'bin', 'ffprobe.exe')
const FULL = process.env['CUEBIND_E2E_FULL'] === '1'
const have = existsSync(ffmpeg) && existsSync(ffprobe)

const base: ConvertOptions = { preset: 'same', container: 'mkv', rateMode: 'crf', crf: 23, videoKbps: 2500, targetMB: 25, audioKbps: 128, speed: 'ultrafast', audio: 'auto', keepSubs: true, maxHeight: null }
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const sh = (args: string[]) => execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] })

interface Source { key: string; file: string; vcodec: string; acodec: string | null }
/** Representative sources: one per codec family a person is likely to drop in. [name, input args, output args] */
const MAKERS: { key: string; file: string; args: string[] }[] = [
  { key: 'h264-aac', file: 'Süß h264 aac.mkv', args: ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac'] },
  { key: 'hevc-ac3', file: 'hevc ac3.mkv', args: ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-c:a', 'ac3'] },
  { key: 'vp9-opus', file: 'vp9 opus.webm', args: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus'] },
  { key: 'mpeg4-mp3', file: 'mpeg4 mp3.avi', args: ['-c:v', 'mpeg4', '-q:v', '5', '-tag:v', 'xvid', '-c:a', 'libmp3lame'] },
  { key: 'mpeg2-mp2', file: 'mpeg2 mp2.mpg', args: ['-c:v', 'mpeg2video', '-q:v', '5', '-c:a', 'mp2', '-f', 'mpeg'] },
  { key: 'theora-vorbis', file: 'theora vorbis.ogv', args: ['-c:v', 'libtheora', '-q:v', '6', '-c:a', 'libvorbis'] },
  // VC-1 / WMV 9 cannot be created by this build, so WMV 8 + WMA stands in for "an old Windows Media file".
  { key: 'wmv2-wma', file: 'wmv2 wma.wmv', args: ['-c:v', 'wmv2', '-q:v', '4', '-c:a', 'wmav2', '-f', 'asf'] }
]
/** What each source is converted to by default. The full matrix replaces this with every format. */
const SUBSET: Record<string, FormatId[]> = {
  'h264-aac': [...FORMAT_IDS],
  'hevc-ac3': ['mp4', 'mov', 'ts', 'webm', 'avi'],
  'vp9-opus': ['mkv', 'mp4', 'avi', 'mpeg'],
  'mpeg4-mp3': ['mkv', 'mp4', 'webm', 'wmv', 'flv', '3gp', 'ogv'],
  'mpeg2-mp2': ['mp4', 'webm', 'avi', 'ts', 'mkv'],
  'theora-vorbis': ['mp4', 'mkv', 'webm', 'avi'],
  'wmv2-wma': ['mkv', 'mp4', 'avi']
}

describe.skipIf(!have)('conversion matrix e2e (real FFmpeg)', () => {
  let dir = ''
  let caps = { encoders: new Set<string>(), muxers: new Set<string>() }
  const sources = new Map<string, Source>()
  const special = new Map<string, string>()
  const originals = new Map<string, string>() // path -> sha256 before any conversion

  /** One conversion with the production builder and runner. Returns the output and what happened. */
  async function convert(srcPath: string, target: FormatId, o: Partial<ConvertOptions> = {}, tag = '') {
    const info = await probeFile(ffprobe, srcPath)
    const out = join(dir, `out Ü ${tag}${FORMATS[target].extension.slice(1)}${Date.now()}${Math.floor(Math.random() * 1e6)}${FORMATS[target].extension}`)
    const b = buildConvertArgs(srcPath, info, out, { ...base, ...o, container: target }, undefined, caps)
    const t0 = Date.now()
    const r = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(b.args), durationSec: info.durationSec, onProgress: () => {} }).promise
    return { out, b, r, info, ms: Date.now() - t0 }
  }
  /** Decode every frame of every stream; anything printed at error level fails the check. */
  function decodeErrors(path: string): string {
    const r = spawnSync(ffmpeg, ['-v', 'error', '-i', path, '-f', 'null', '-'], { encoding: 'utf8' })
    return `${r.status === 0 ? '' : `exit ${r.status} `}${r.stderr.trim()}`
  }
  const frames = (path: string): number => {
    const j = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'json', path], { encoding: 'utf8' }))
    return Number(j.streams?.[0]?.nb_read_frames ?? 0)
  }
  /** MP4-family files store MP2 as generic MPEG audio, which the probe then calls MP3. Both names are the same stream there. */
  const sameAudio = (target: FormatId, a: string | null, b: string | null) => a === b || (['mp4', 'mov', '3gp'].includes(target) && ['mp2', 'mp3'].includes(a ?? '') && ['mp2', 'mp3'].includes(b ?? ''))
  /** What the output must contain, from the format table alone (independent of the planner): copy when allowed, else the format's default encoder. */
  function expected(src: MediaInfo, target: FormatId, o: Partial<ConvertOptions> = {}) {
    const f = FORMATS[target]
    const v = formatHoldsVideo(target, src.video!.codec) ? src.video!.codec : VIDEO_ENCODERS[f.defaultVideoEncoder]!.codec
    const a = src.audio.length === 0 ? null : (formatHoldsAudio(target, src.audio[0]!.codec) && o.audio !== 'aac') ? src.audio[0]!.codec : AUDIO_ENCODERS[f.defaultAudioEncoder]!.codec
    return { v, a }
  }

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'cuebind matrix Süß '))
    const list = (w: string) => execFileSync(ffmpeg, ['-hide_banner', `-${w}`], { encoding: 'utf8' })
    caps = { encoders: parseEncoderNames(list('encoders')), muxers: parseMuxerNames(list('muxers')) }
    const V = (size = '160x90', rate = 25) => ['-f', 'lavfi', '-i', `testsrc2=duration=2:size=${size}:rate=${rate}`]
    const A = ['-f', 'lavfi', '-i', 'sine=duration=2:sample_rate=44100']
    for (const m of MAKERS) {
      const path = join(dir, m.file)
      try { sh([...V(), ...A, '-ac', '2', ...m.args, path]) } catch { continue } // a build without that encoder just skips the source
      sources.set(m.key, { key: m.key, file: path, vcodec: '', acodec: null })
    }
    const make = (key: string, file: string, args: string[]) => { const p = join(dir, file); try { sh(args.concat(p)); special.set(key, p) } catch { /* optional */ } }
    make('noaudio', 'no audio.mp4', [...V(), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-an'])
    make('10bit', 'ten bit.mkv', [...V(), ...A, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le', '-c:a', 'aac'])
    make('odd', 'odd size.mkv', [...V('161x91'), ...A, '-vf', 'format=yuv444p', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv444p', '-c:a', 'aac'])
    make('interlaced', 'interlaced 25.mpg', [...V('160x90', 50), ...A, '-ac', '2', '-vf', 'tinterlace=interleave_top', '-c:v', 'mpeg2video', '-flags', '+ildct+ilme', '-top', '1', '-c:a', 'mp2', '-f', 'mpeg'])
    make('rate10', 'ten fps.mkv', [...V('160x90', 10), ...A, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac'])
    // Two audio tracks (stereo AAC English = default, 5.1 AC-3 French), two subtitle tracks (SRT, styled ASS), two chapters.
    const srt = join(dir, 's.srt'), ass = join(dir, 's.ass'), meta = join(dir, 'meta.txt')
    writeFileSync(srt, '1\n00:00:00,000 --> 00:00:01,500\nHello\n\n')
    writeFileSync(ass, '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:01.50,Default,,0,0,0,,Styled\n')
    writeFileSync(meta, ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1000\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1000\nEND=2000\ntitle=Two\n')
    make('multi', 'multi Süß.mkv', [...V(), ...A, '-f', 'lavfi', '-i', 'sine=duration=2:sample_rate=48000', '-i', srt, '-i', ass, '-i', meta,
      '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-map', '4:s', '-map_chapters', '5',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a:0', 'aac', '-ac:a:0', '2', '-c:a:1', 'ac3', '-ac:a:1', '6', '-c:s:0', 'srt', '-c:s:1', 'ass',
      '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=fra', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=spa', '-disposition:a:0', 'default', '-disposition:a:1', '0'])
    for (const p of [...[...sources.values()].map((s) => s.file), ...special.values()]) originals.set(p, sha(p))
  })
  afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  it('could build the main source (otherwise nothing below means anything)', () => {
    expect(sources.has('h264-aac')).toBe(true)
  })

  // ---------------- the matrix ----------------
  for (const m of MAKERS) {
    const targets = FULL ? FORMAT_IDS : SUBSET[m.key]!
    it(`${m.key} -> ${targets.join(', ')}`, async () => {
      const s = sources.get(m.key)
      if (!s) return // this build cannot create that kind of source
      for (const target of targets) {
        if (!caps.muxers.has(FORMATS[target].muxer) || !caps.encoders.has(FORMATS[target].defaultVideoEncoder)) continue // format not in this build: list-formats reports it
        const label = `${m.key} -> ${target}`
        const { out, b, r, info, ms } = await convert(s.file, target, {}, 'm ')
        expect(r.exitCode, `${label}: ${r.log.split('\n').slice(-6).join(' | ')}`).toBe(0)
        expect(existsSync(out), label).toBe(true)
        expect(decodeErrors(out), `${label} decode`).toBe('')
        const o = await probeFile(ffprobe, out)
        const want = expected(info, target)
        expect(o.video?.codec, `${label} video codec`).toBe(want.v)
        expect(o.audio.length, `${label} audio tracks`).toBe(info.audio.length ? 1 : 0)
        expect(sameAudio(target, o.audio[0]?.codec ?? null, want.a), `${label} audio codec ${o.audio[0]?.codec} vs ${want.a}`).toBe(true)
        expect(formatHoldsVideo(target, o.video!.codec), `${label} codec allowed`).toBe(true)
        expect(Math.abs((o.durationSec ?? 0) - (info.durationSec ?? 0)), `${label} duration`).toBeLessThanOrEqual(0.5)
        expect(o.video?.width, `${label} width`).toBe(info.video!.width); expect(o.video?.height, `${label} height`).toBe(info.video!.height)
        expect(frames(out), `${label} frames`).toBeGreaterThanOrEqual(30) // 2 s at >= 24 fps, minus a little
        expect(o.subtitles.length, `${label} subtitles`).toBe(0)
        expect(statSync(out).size, label).toBeGreaterThan(2000)
        // "Fast" means copied: the codec is the source's own, and it did not take re-encoding time.
        if (b.plan.speed === 'fast') {
          expect(o.video?.codec, `${label} copied video`).toBe(info.video!.codec); expect(sameAudio(target, o.audio[0]?.codec ?? null, info.audio[0]?.codec ?? null), `${label} copied audio`).toBe(true)
          expect(ms, `${label} fast job took ${ms} ms`).toBeLessThan(4000)
        }
      }
    }, 240_000)
  }

  it('MKV H.264/AAC -> MP4 is a pure copy (fast, no re-encoding), with the web-friendly layout', async () => {
    const s = sources.get('h264-aac')!
    const { out, b, r } = await convert(s.file, 'mp4')
    expect(r.exitCode).toBe(0); expect(b.plan.speed).toBe('fast'); expect(b.mode).toBe('copy')
    expect(b.args.join(' ')).toContain('-c:v copy -c:a copy')
    expect(decodeErrors(out)).toBe('')
    // faststart: the index (moov) sits before the media data
    const buf = readFileSync(out); expect(buf.indexOf('moov')).toBeGreaterThan(-1); expect(buf.indexOf('moov')).toBeLessThan(buf.indexOf('mdat'))
  })

  // ---------------- special cases ----------------
  it('multi-track file: audio, subtitles and chapters follow each format\'s rules', async () => {
    const p = special.get('multi'); if (!p) return
    const src = await probeFile(ffprobe, p)
    expect([src.audio.length, src.subtitles.length, src.detail?.chapters]).toEqual([2, 2, 2])
    const probeOut = async (t: FormatId, o: Partial<ConvertOptions> = {}) => {
      const { out, r, b } = await convert(p, t, o, 'x ')
      expect(r.exitCode, `${t}: ${r.log.split('\n').slice(-5).join(' | ')}`).toBe(0); expect(decodeErrors(out), `${t} decode`).toBe('')
      return { info: await probeFile(ffprobe, out), b }
    }
    const mkv = await probeOut('mkv')
    expect([mkv.info.audio.length, mkv.info.subtitles.map((s) => s.codec), mkv.info.detail?.chapters]).toEqual([2, ['subrip', 'ass'], 2])
    expect(mkv.info.audio.map((a) => a.language)).toEqual(['eng', 'fra']); expect(mkv.info.detail?.audio.map((a) => a.isDefault)).toEqual([true, false])
    expect(mkv.b.plan.speed).toBe('fast')
    const mp4 = await probeOut('mp4')
    expect([mp4.info.audio.length, mp4.info.subtitles.map((s) => s.codec), mp4.info.detail?.chapters]).toEqual([2, ['mov_text', 'mov_text'], 2])
    expect(mp4.info.audio.map((a) => a.language)).toEqual(['eng', 'fra'])
    expect(mp4.b.warnings.join(' ')).toMatch(/Styled subtitles/)
    const mov = await probeOut('mov'); expect(mov.info.subtitles.length).toBe(2)
    const webm = await probeOut('webm')
    expect([webm.info.audio.map((a) => a.codec), webm.info.subtitles.map((s) => s.codec)]).toEqual([['opus', 'opus'], ['webvtt', 'webvtt']])
    expect(webm.info.audio[1]?.channels).toBe(6) // 5.1 is kept where the encoder holds it
    const avi = await probeOut('avi')
    expect([avi.info.audio.map((a) => a.codec), avi.info.subtitles.length, avi.info.detail?.chapters]).toEqual([['mp3', 'ac3'], 0, 0])
    expect(avi.b.warnings.join(' ')).toMatch(/2 subtitle tracks were left out.*Choose MKV/); expect(avi.b.warnings.join(' ')).toMatch(/cannot hold chapters/)
    for (const t of ['flv', 'wmv', 'mpeg', 'ogv', '3gp'] as FormatId[]) { // formats that hold one audio track: the default one (English) is kept
      if (!caps.muxers.has(FORMATS[t].muxer)) continue
      const x = await probeOut(t)
      expect([t, x.info.audio.length, x.info.audio[0]?.language ?? 'eng', x.info.subtitles.length]).toEqual([t, 1, 'eng', 0])
      expect(x.b.warnings.join(' ')).toMatch(/holds one audio track/)
    }
    // "Convert all audio" down-mixes 5.1 where the audio format is stereo only
    const mp3 = await probeOut('avi', { audio: 'aac' })
    expect(mp3.info.audio.map((a) => [a.codec, a.channels])).toEqual([['mp3', 2], ['mp3', 2]])
  }, 240_000)

  it('a file without audio stays without audio, and without invented tracks', async () => {
    const p = special.get('noaudio'); if (!p) return
    for (const t of ['mp4', 'webm', 'avi', 'mpeg', 'flv'] as FormatId[]) {
      const { out, r } = await convert(p, t, {}, 'n ')
      expect(r.exitCode, t).toBe(0); expect(decodeErrors(out), t).toBe('')
      expect((await probeFile(ffprobe, out)).audio.length, t).toBe(0)
    }
  })

  it('10-bit video becomes 8-bit where the encoder needs it, with a warning (and 10-bit H.264 is simply copied where the format holds it)', async () => {
    const p = special.get('10bit'); if (!p) return
    for (const t of ['webm', 'mpeg', 'ogv', 'wmv'] as FormatId[]) {
      if (!caps.muxers.has(FORMATS[t].muxer)) continue
      const { out, r, b } = await convert(p, t, {}, 't ')
      expect(r.exitCode, t).toBe(0); expect(decodeErrors(out), t).toBe('')
      const pix = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', out], { encoding: 'utf8' }).trim()
      expect(pix.replace(/,$/, ''), t).toBe('yuv420p')
      expect(b.warnings.join(' '), t).toMatch(/10-bit/)
    }
  })

  it('odd dimensions: re-encodes to even sizes instead of failing', async () => {
    const p = special.get('odd'); if (!p) return
    for (const [t, o] of [['webm', {}], ['mpeg', {}], ['ogv', {}], ['mkv', { preset: 'smaller' }]] as [FormatId, Partial<ConvertOptions>][]) {
      if (!caps.muxers.has(FORMATS[t].muxer)) continue
      const { out, r } = await convert(p, t, o, 'o ')
      expect(r.exitCode, `${t}: ${r.log.split('\n').slice(-4).join(' | ')}`).toBe(0); expect(decodeErrors(out), t).toBe('')
      const v = (await probeFile(ffprobe, out)).video!
      expect([v.width! % 2, v.height! % 2], t).toEqual([0, 0]); expect(v.width, t).toBe(160); expect(v.height, t).toBe(90)
    }
  })

  it('MPEG gets a legal frame rate from odd ones (10 fps), and keeps a legal one (25 fps)', async () => {
    const legal = MPEG_RATES.map((r) => Math.round((r.num / r.den) * 100) / 100)
    const p10 = special.get('rate10')
    if (p10) { const { out, r } = await convert(p10, 'mpeg', {}, 'r '); expect(r.exitCode).toBe(0); expect(decodeErrors(out)).toBe('')
      expect(legal).toContain((await probeFile(ffprobe, out)).video!.fps); expect(Math.abs(((await probeFile(ffprobe, out)).durationSec ?? 0) - 2)).toBeLessThanOrEqual(0.5) }
    const s = sources.get('h264-aac')!
    const { out } = await convert(s.file, 'mpeg', {}, 'r ')
    expect((await probeFile(ffprobe, out)).video!.fps).toBe(25)
  })

  it('interlaced MPEG-2 is de-interlaced one frame per frame: the frame rate is not doubled', async () => {
    const p = special.get('interlaced'); if (!p) return
    const src = await probeFile(ffprobe, p)
    expect(src.detail?.video?.fieldOrder).toMatch(/^(tt|bb|tb|bt)$/)
    for (const t of ['avi', 'mp4'] as FormatId[]) {
      const { out, r, b } = await convert(p, t, {}, 'i ')
      expect(r.exitCode, t).toBe(0); expect(decodeErrors(out), t).toBe('')
      if (t === 'avi') expect(b.args.join(' ')).toContain('yadif=mode=send_frame')
      const o = await probeFile(ffprobe, out)
      expect(o.video!.fps, t).toBe(src.video!.fps); expect(frames(out), t).toBeLessThanOrEqual(Math.round((src.video!.fps ?? 25) * 2) + 2)
    }
  })

  it('"Smaller file" (H.265) works for MP4, MKV, MOV and TS, and is refused (not failed) elsewhere', async () => {
    const s = sources.get('h264-aac')!
    for (const t of ['mp4', 'mkv', 'mov', 'ts'] as FormatId[]) {
      const { out, r } = await convert(s.file, t, { preset: 'smaller', crf: 30 }, 'h ')
      expect(r.exitCode, t).toBe(0); expect(decodeErrors(out), t).toBe('')
      expect((await probeFile(ffprobe, out)).video!.codec, t).toBe('hevc')
    }
    for (const t of ['webm', 'avi', 'wmv', 'flv', 'mpeg', 'ogv', '3gp'] as FormatId[]) await expect(convert(s.file, t, { preset: 'smaller' })).rejects.toThrow(ConvertPlanError)
  })

  it('bitrate mode works for every format that re-encodes', async () => {
    const s = sources.get('vp9-opus'); if (!s) return
    for (const t of ['mp4', 'webm', 'avi', 'wmv', 'flv', 'mpeg', 'ts', 'ogv', '3gp', 'mov'] as FormatId[]) {
      if (!caps.muxers.has(FORMATS[t].muxer) || t === 'webm') continue // WebM would copy VP9
      const { out, r } = await convert(s.file, t, { rateMode: 'bitrate', videoKbps: 400 }, 'b ')
      expect(r.exitCode, `${t}: ${r.log.split('\n').slice(-4).join(' | ')}`).toBe(0); expect(decodeErrors(out), t).toBe('')
    }
  })

  it('a missing muxer is refused with a plain message before anything runs', async () => {
    const s = sources.get('h264-aac')!
    const info = await probeFile(ffprobe, s.file)
    const thin = { encoders: caps.encoders, muxers: new Set([...caps.muxers].filter((m) => m !== 'avi')) }
    expect(() => buildConvertArgs(s.file, info, 'o.avi', { ...base, container: 'avi' }, undefined, thin)).toThrow(/AVI is not available/)
  })

  it('cancelling mid-job leaves no partial file, and the original is untouched', async () => {
    const long = join(dir, 'long Ü source.mkv')
    sh(['-f', 'lavfi', '-i', 'testsrc2=duration=60:size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=duration=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-c:a', 'aac', long])
    originals.set(long, sha(long))
    const info = await probeFile(ffprobe, long)
    const out = join(dir, 'cancelled Ü.mkv')
    const q = new JobQueue({ ffmpegPath: () => ffmpeg, concurrency: () => 1, onChange: () => {}, tempRoot: join(dir, 'tmp') })
    const { args } = buildConvertArgs(long, info, out, { ...base, preset: 'smaller', container: 'mkv', speed: 'slow', crf: 18 }, undefined, caps) // x265 "slow" on 60 s of 720p takes long enough
    const job = q.add({ title: 'cancel me', inputPaths: [long], outputPath: out, args, durationSec: info.durationSec })
    const status = () => q.list().find((j) => j.id === job.id)!
    for (let i = 0; i < 200 && !(status().status === 'running' && status().progress.outTimeSec > 0); i++) await new Promise((r) => setTimeout(r, 50))
    expect(status().status).toBe('running')
    q.cancel(job.id)
    for (let i = 0; i < 200 && status().status === 'running'; i++) await new Promise((r) => setTimeout(r, 50))
    await q.shutdown()
    expect(status().status).toBe('cancelled')
    expect(existsSync(out)).toBe(false)
    expect(readdirSync(dir).filter((f) => f.startsWith('cancelled'))).toEqual([])
  }, 60_000)

  it('never overwrites: an existing output makes the job refuse rather than replace it', async () => {
    const s = sources.get('h264-aac')!
    const { out } = await convert(s.file, 'mp4', {}, 'w ')
    const before = sha(out)
    const info = await probeFile(ffprobe, s.file)
    const { args } = buildConvertArgs(s.file, info, out, { ...base, container: 'mp4', crf: 40 })
    const r = await runFfmpeg({ ffmpegPath: ffmpeg, args: buildFullArgs(args), durationSec: 2, onProgress: () => {} }).promise
    void r; expect(sha(out)).toBe(before) // some FFmpeg versions exit 0 here; either way the existing file is untouched (Cuebind also never reuses a name)
  })

  it('originals are byte-identical after everything above', () => {
    expect(originals.size).toBeGreaterThan(5)
    for (const [p, h] of originals) expect(sha(p), p).toBe(h)
  })
})
