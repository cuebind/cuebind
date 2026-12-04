import { describe, expect, it } from 'vitest'
import type { MediaInfo, StreamDetail } from '@shared/types'
import { buildTrimArgs, exactVideoArgs } from './trim'

const S = (index: number, type: StreamDetail['type'], codec: string, language: string | null = null, isDefault = false): StreamDetail => ({ index, type, codec, language, title: null, isDefault })
const info = (path: string, vcodec: string, extra: StreamDetail[] = []): MediaInfo => ({
  path, container: 'x', durationSec: 100, sizeBytes: 1, bitrate: 1, video: { codec: vcodec, width: 1280, height: 720, fps: 25 }, audio: [], subtitles: [],
  streams: [S(0, 'video', vcodec), S(1, 'audio', 'aac', 'en', true), ...extra]
})
const T = { startSec: 3, newDurationSec: 95, mode: 'fast' as const }

describe('buildTrimArgs: fast', () => {
  it('seeks before the input, limits the duration, copies streams and avoids negative timestamps', () => {
    const { args } = buildTrimArgs('in.mkv', info('in.mkv', 'h264'), 'out.mkv', T)
    expect(args).toEqual(['-ss', '3.000', '-i', 'in.mkv', '-t', '95.000', '-map_chapters', '0', '-map', '0:0', '-map', '0:1', '-map', '0:t?', '-c', 'copy', '-avoid_negative_ts', 'make_zero', 'out.mkv'])
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'))
    expect(args.indexOf('-t')).toBeGreaterThan(args.indexOf('-i'))
    expect(args.join(' ')).not.toMatch(/libx26|-crf/)
  })
  it('keeps every audio and subtitle track whatever the language, and does not touch default flags', () => {
    const { args } = buildTrimArgs('in.mkv', info('in.mkv', 'h264', [S(2, 'audio', 'aac', 'ja'), S(3, 'subtitle', 'subrip', 'xx-unknown')]), 'o.mkv', T)
    expect(args).toEqual(expect.arrayContaining(['0:1', '0:2', '0:3']))
    expect(args.join(' ')).not.toContain('-disposition')
  })
  it('MP4: copy with faststart, picture subtitles left out with a warning', () => {
    const r = buildTrimArgs('in.mp4', info('in.mp4', 'h264', [S(2, 'subtitle', 'hdmv_pgs_subtitle', 'en')]), 'out.mp4', T)
    expect(r.ext).toBe('.mp4'); expect(r.args).not.toContain('0:2'); expect(r.args).toContain('+faststart'); expect(r.warnings.join(' ')).toMatch(/cannot be stored in MP4/)
  })
})

describe('buildTrimArgs: exact', () => {
  const exact = (v: string, path = 'in.mkv') => buildTrimArgs(path, info(path, v), 'out.mkv', { ...T, mode: 'exact' })
  it('H.264 -> CRF 18, HEVC -> CRF 20, anything else -> H.264 CRF 18', () => {
    expect(exact('h264').args).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-crf', '18']))
    expect(exact('hevc').args).toEqual(expect.arrayContaining(['-c:v', 'libx265', '-crf', '20', '-tag:v', 'hvc1']))
    for (const other of ['vp9', 'av1', 'mpeg4']) expect(exact(other).args).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p']))
    expect(exactVideoArgs(undefined).vcodec).toBe('h264')
  })
  it('copies audio and subtitles; the specific video option comes after the general copy option', () => {
    const a = exact('h264').args
    expect(a.slice(a.indexOf('-c'), a.indexOf('-c') + 2)).toEqual(['-c', 'copy'])
    expect(a.indexOf('-c:v')).toBeGreaterThan(a.indexOf('-c'))
  })
  it('seeks in two steps: quick seek before the input (5 s early), exact seek after it', () => {
    const late = buildTrimArgs('in.mkv', info('in.mkv', 'h264'), 'o.mkv', { startSec: 60, newDurationSec: 30, mode: 'exact' }).args
    expect(late.slice(0, 7)).toEqual(['-ss', '55.000', '-i', 'in.mkv', '-ss', '5.000', '-t'])
    const early = exact('h264').args // start 3 s: nothing to skip quickly
    expect(early.slice(0, 6)).toEqual(['-ss', '0.000', '-i', 'in.mkv', '-ss', '3.000'])
  })
  it('a WebM source that must be re-encoded to H.264 is saved as MKV', () => {
    const r = buildTrimArgs('in.webm', info('in.webm', 'vp9'), 'o.mkv', { ...T, mode: 'exact' })
    expect(r.ext).toBe('.mkv'); expect(r.warnings.join(' ')).toMatch(/saved as MKV/)
    expect(buildTrimArgs('in.webm', info('in.webm', 'vp9'), 'o.webm', T).ext).toBe('.webm') // fast mode keeps WebM
  })
})

describe('buildTrimArgs: MPEG program streams (.mpg, .mpeg, .vob)', () => {
  it('fast: generates timestamps and seeks AFTER the input (reads from the start) so the first audio packet is whole', () => {
    const { args } = buildTrimArgs('D:\\dvd\\a.vob', info('D:\\dvd\\a.vob', 'mpeg2video'), 'out.mkv', T)
    expect(args.slice(0, 5)).toEqual(['-fflags', '+genpts', '-i', 'D:\\dvd\\a.vob', '-ss'])
    expect(args.indexOf('-ss')).toBeGreaterThan(args.indexOf('-i'))
    expect(args.filter((a) => a === '-ss')).toHaveLength(1)
    expect(args[args.indexOf('-ss') + 1]).toBe('3.000')
  })
  it('exact: also reads from the start with a single output-side seek, and still re-encodes the video', () => {
    const { args } = buildTrimArgs('a.mpg', info('a.mpg', 'mpeg2video'), 'out.mkv', { ...T, mode: 'exact' })
    expect(args.filter((a) => a === '-ss')).toHaveLength(1)
    expect(args.indexOf('-ss')).toBeGreaterThan(args.indexOf('-i'))
    expect(args).toContain('-c:v')
  })
  it('other inputs keep the seek in front of the input', () => {
    expect(buildTrimArgs('a.ts', info('a.ts', 'h264'), 'o.mkv', T).args.slice(0, 3)).toEqual(['-ss', '3.000', '-i'])
  })
})
