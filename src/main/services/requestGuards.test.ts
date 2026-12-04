import { describe, expect, it } from 'vitest'
import { FORMAT_IDS } from '@shared/formats'
import { sanitizeAudioRequest, sanitizeConvertOptions, sanitizeConvertPlan, sanitizePreviewFlags, sanitizeTracksRequest, sanitizeTrimRequest } from './requestGuards'

describe('sanitizeTracksRequest', () => {
  it('accepts a good request and canonicalises languages', () => {
    expect(sanitizeTracksRequest({ outputDir: 'D:\\o', inputs: ['a.mkv'], keepAudio: ['en', 'jpn'], keepSubs: ['und'], preferredAudio: 'en', preferredSub: 'none' }))
      .toEqual({ outputDir: 'D:\\o', inputs: ['a.mkv'], keepAudio: ['eng', 'jpn'], keepSubs: ['und'], preferredAudio: 'eng', preferredSub: 'none' })
  })
  it("'none' is only valid for subtitles; empty preference means leave as is", () => {
    const r = sanitizeTracksRequest({ outputDir: 'o', inputs: ['a'], keepAudio: [], keepSubs: [], preferredAudio: 'none', preferredSub: '' })!
    expect(r.preferredAudio).toBe('none') // audio has no "none" choice; an unknown 3-letter tag is kept as it is and matches no track
    expect(r.preferredSub).toBeNull()
  })
  it('rejects wrong shapes', () => {
    for (const bad of [null, 5, {}, { outputDir: '', inputs: [] }, { outputDir: 'o', inputs: 'a' }, { outputDir: 'o', inputs: [1] }, { outputDir: 'o', inputs: [''] }]) expect(sanitizeTracksRequest(bad)).toBeNull()
  })
})
describe('sanitizeTrimRequest', () => {
  it('accepts a good request, unknown mode becomes fast', () => {
    expect(sanitizeTrimRequest({ outputDir: 'o', inputs: ['a'], startSec: 3, endSec: 0, mode: 'weird' })).toEqual({ outputDir: 'o', inputs: ['a'], startSec: 3, endSec: 0, mode: 'fast' })
    expect(sanitizeTrimRequest({ outputDir: 'o', inputs: ['a'], startSec: 1.5, endSec: 2, mode: 'exact' })?.mode).toBe('exact')
  })
  it('rejects negative, huge and non-numeric times', () => {
    for (const [s, e] of [[-1, 0], [0, NaN], ['3', 0], [0, Infinity], [1e9, 0]] as const) expect(sanitizeTrimRequest({ outputDir: 'o', inputs: ['a'], startSec: s, endSec: e, mode: 'fast' })).toBeNull()
    expect(sanitizeTrimRequest({ outputDir: 'o', inputs: [], startSec: 1, endSec: 1 })).toEqual({ outputDir: 'o', inputs: [], startSec: 1, endSec: 1, mode: 'fast' })
  })
})

describe('sanitizeConvertOptions / sanitizeConvertPlan', () => {
  const good = { preset: 'same', container: 'avi', rateMode: 'crf', crf: 23, videoKbps: 2500, audioKbps: 192, speed: 'medium', audio: 'auto', keepSubs: true }
  it('accepts a good request for every output format', () => {
    for (const id of FORMAT_IDS) expect(sanitizeConvertOptions({ ...good, container: id })?.container).toBe(id)
    expect(sanitizeConvertPlan({ ...good, outputDir: 'D:\\o', inputs: ['a.avi'] })).toEqual({ ...good, maxHeight: null, targetMB: 25, outputDir: 'D:\\o', inputs: ['a.avi'] })
  })
  it('rejects unknown formats, presets, speeds, audio and rate modes', () => {
    for (const bad of [{ container: 'gif' }, { container: 'AVI' }, { container: 5 }, { preset: 'best' }, { speed: 'warp' }, { audio: 'dts' }, { rateMode: 'vbr' }, { keepSubs: 'yes' }, {}])
      expect(sanitizeConvertOptions('container' in bad || Object.keys(bad).length ? { ...good, ...bad } : null), JSON.stringify(bad)).toBeNull()
  })
  it('rejects non-objects', () => { for (const bad of [null, undefined, 5, 'x', []]) expect(sanitizeConvertOptions(bad)).toBeNull() })
  it('limits numbers instead of passing them on', () => {
    expect(sanitizeConvertOptions({ ...good, crf: 999 })?.crf).toBe(51); expect(sanitizeConvertOptions({ ...good, crf: -4 })?.crf).toBe(0)
    expect(sanitizeConvertOptions({ ...good, crf: 22.6 })?.crf).toBe(23); expect(sanitizeConvertOptions({ ...good, crf: 'x' })?.crf).toBe(23)
    expect(Number.isNaN(sanitizeConvertOptions({ ...good, videoKbps: 'x' })!.videoKbps)).toBe(true) // the builder turns NaN into the default
  })
  it('a plan needs an output folder and a list of file names', () => {
    for (const bad of [{}, { outputDir: '' , inputs: [] }, { outputDir: 'o', inputs: 'a' }, { outputDir: 'o', inputs: [1] }, { outputDir: 'o', inputs: [''] }, { outputDir: 5, inputs: [] }])
      expect(sanitizeConvertPlan({ ...good, ...bad })).toBeNull()
    expect(sanitizeConvertPlan({ ...good, outputDir: 'o', inputs: [] })?.inputs).toEqual([])
  })
  it('extra fields from the renderer are dropped', () => {
    expect(sanitizeConvertPlan({ ...good, outputDir: 'o', inputs: ['a'], evil: '--rm' })).not.toHaveProperty('evil')
  })
})

describe('target file size (rateMode size, targetMB)', () => {
  const good = { preset: 'smaller', container: 'mkv', rateMode: 'size', crf: 23, videoKbps: 2500, targetMB: 25, audioKbps: 192, speed: 'medium', audio: 'auto', keepSubs: true }
  it('accepts the size rate mode and keeps the wanted size', () => {
    expect(sanitizeConvertOptions(good)).toMatchObject({ rateMode: 'size', targetMB: 25 })
    expect(sanitizeConvertOptions({ ...good, targetMB: 8 })?.targetMB).toBe(8)
    expect(sanitizeConvertPlan({ ...good, outputDir: 'o', inputs: ['a.mkv'] })).toMatchObject({ rateMode: 'size', targetMB: 25, outputDir: 'o' })
  })
  it('still rejects unknown rate modes', () => { expect(sanitizeConvertOptions({ ...good, rateMode: 'vbr' })).toBeNull() })
  it('limits the size to 1 to 100000 MB, in whole MB', () => {
    expect(sanitizeConvertOptions({ ...good, targetMB: 0 })?.targetMB).toBe(1); expect(sanitizeConvertOptions({ ...good, targetMB: -10 })?.targetMB).toBe(1)
    expect(sanitizeConvertOptions({ ...good, targetMB: 1e12 })?.targetMB).toBe(100_000); expect(sanitizeConvertOptions({ ...good, targetMB: 100_001 })?.targetMB).toBe(100_000)
    expect(sanitizeConvertOptions({ ...good, targetMB: 24.6 })?.targetMB).toBe(25)
  })
  it('a missing or silly size means the default, so a request from older code keeps working', () => {
    const { targetMB: _gone, ...old } = good
    expect(sanitizeConvertOptions(old)?.targetMB).toBe(25)
    for (const bad of ['8', null, NaN, Infinity, {}, [8]]) expect(sanitizeConvertOptions({ ...good, targetMB: bad })?.targetMB, String(bad)).toBe(25)
    expect(sanitizeConvertOptions({ ...good, rateMode: 'crf', targetMB: undefined })?.targetMB).toBe(25)
  })
})

describe('maxHeight (resolution)', () => {
  const good = { preset: 'same', container: 'mp4', rateMode: 'crf', crf: 23, videoKbps: 2500, audioKbps: 192, speed: 'medium', audio: 'auto', keepSubs: true }
  it('keeps the three allowed caps', () => { for (const h of [1080, 720, 480]) expect(sanitizeConvertOptions({ ...good, maxHeight: h })?.maxHeight).toBe(h) })
  it('a missing field (an older caller) means Keep original', () => { expect(sanitizeConvertOptions(good)?.maxHeight).toBeNull() })
  it('anything else becomes Keep original instead of reaching the command', () => {
    for (const bad of [0, -720, 100000, 719, '720', '720p', NaN, true, {}, [720], "1080,scale=1:1"]) expect(sanitizeConvertOptions({ ...good, maxHeight: bad })?.maxHeight, String(bad)).toBeNull()
  })
  it('is carried by a plan', () => { expect(sanitizeConvertPlan({ ...good, maxHeight: 480, outputDir: 'o', inputs: ['a'] })?.maxHeight).toBe(480) })
})

describe('sanitizePreviewFlags (preview:start)', () => {
  it('keeps the pictures by default, so existing callers are unchanged', () => {
    for (const raw of [undefined, null, {}, { frames: true }]) expect(sanitizePreviewFlags(raw)).toEqual({ frames: true })
  })
  it('turns the pictures off only for an explicit false', () => { expect(sanitizePreviewFlags({ frames: false })).toEqual({ frames: false }) })
  it('treats anything else as the default and drops unknown fields', () => {
    for (const raw of [5, 'false', [], { frames: 0 }, { frames: 'false' }, { frames: null }, { frames: 'no', extra: 1 }]) expect(sanitizePreviewFlags(raw)).toEqual({ frames: true })
    expect(Object.keys(sanitizePreviewFlags({ frames: false, evil: '../x' }))).toEqual(['frames'])
  })
})

describe('trashOriginals (move originals to the Recycle Bin)', () => {
  const good = { preset: 'smaller', container: 'mkv', rateMode: 'crf', crf: 28, videoKbps: 2500, targetMB: 25, audioKbps: 192, speed: 'medium', audio: 'auto', keepSubs: true }
  const plan = (extra: object) => sanitizeConvertPlan({ ...good, outputDir: 'o', inputs: ['a.mkv'], ...extra })
  it('is on only for an explicit true', () => { expect(plan({ trashOriginals: true })?.trashOriginals).toBe(true) })
  it('missing or anything else means off', () => {
    expect(plan({})).not.toHaveProperty('trashOriginals')
    for (const v of [false, 'true', 1, 'yes', null, {}, [true]]) expect(plan({ trashOriginals: v }), JSON.stringify(v)).not.toHaveProperty('trashOriginals')
  })
  it('never reaches the settings of a preview or a preset', () => {
    expect(sanitizeConvertOptions({ ...good, trashOriginals: true })).not.toHaveProperty('trashOriginals')
  })
})

describe('sanitizeAudioRequest', () => {
  const good = { outputDir: 'D:\\o', inputs: ['a.mkv'], target: 'mp3', kbps: 192, track: 'en', reencode: true }
  it('accepts a good request and canonicalises the language', () => {
    expect(sanitizeAudioRequest(good)).toEqual({ outputDir: 'D:\\o', inputs: ['a.mkv'], target: 'mp3', kbps: 192, track: 'eng', reencode: true })
  })
  it('accepts every target', () => {
    for (const target of ['mp3', 'aac', 'flac', 'opus']) expect(sanitizeAudioRequest({ ...good, target })?.target).toBe(target)
  })
  it('rejects an unknown target and wrong shapes', () => {
    for (const bad of [null, 5, {}, { ...good, target: 'wav' }, { ...good, target: undefined }, { ...good, outputDir: '' }, { ...good, inputs: 'a' }, { ...good, inputs: [1] }, { ...good, inputs: [''] }])
      expect(sanitizeAudioRequest(bad)).toBeNull()
  })
  it('a bit rate the format does not offer becomes null (the format default); FLAC never has one', () => {
    expect(sanitizeAudioRequest({ ...good, kbps: 999 })?.kbps).toBeNull()
    expect(sanitizeAudioRequest({ ...good, kbps: '192' })?.kbps).toBeNull()
    expect(sanitizeAudioRequest({ ...good, target: 'opus', kbps: 320 })?.kbps).toBeNull()
    expect(sanitizeAudioRequest({ ...good, target: 'opus', kbps: 128 })?.kbps).toBe(128)
    expect(sanitizeAudioRequest({ ...good, target: 'flac', kbps: 192 })?.kbps).toBeNull()
  })
  it('no track and "re-encode" only when it is exactly true', () => {
    const r = sanitizeAudioRequest({ ...good, track: '', reencode: 'yes' })!
    expect(r.track).toBeNull(); expect(r.reencode).toBe(false)
    expect(sanitizeAudioRequest({ ...good, track: 5 })?.track).toBeNull()
    expect(sanitizeAudioRequest({ outputDir: 'o', inputs: ['a'], target: 'flac' })).toEqual({ outputDir: 'o', inputs: ['a'], target: 'flac', kbps: null, track: null, reencode: false })
  })
})
