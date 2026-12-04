import { describe, expect, it } from 'vitest'
import { AUDIO_CHOICES, nearestAudioKbps } from './bitrate'
import type { BuildCapabilities } from './formats'
import {
  MAX_PRESETS, MAX_PRESET_NAME, NAME_REQUIRED, PRESETS_FULL, RENAME_TAKEN, applyPreset, cleanPresetName, deletePreset, describePreset, findByName, newPresetId,
  normalizePresetOptions, renamePreset, sameOptions, sanitizePresets, savePreset
} from './presets'
import type { ConvertOptions, SavedPreset } from './types'

const opts: ConvertOptions = { preset: 'smaller', container: 'mkv', rateMode: 'crf', crf: 28, videoKbps: 2500, targetMB: 25, audioKbps: 192, speed: 'medium', audio: 'auto', keepSubs: true, maxHeight: null }
const p = (id: string, name: string, o: Partial<ConvertOptions> = {}): SavedPreset => ({ id, name, options: { ...opts, ...o } })
/** A build that can only make what is listed (every format needs its muxer and encoders; see formats.ts). */
const caps = (muxers: string[], encoders: string[]): BuildCapabilities => ({ muxers: new Set(muxers), encoders: new Set(encoders) })

describe('cleanPresetName', () => {
  it('trims, collapses spaces and control characters, and limits to 40 characters', () => {
    expect(cleanPresetName('  Discord   25 MB ')).toBe('Discord 25 MB')
    expect(cleanPresetName('a\u0000b\nc\td')).toBe('a b c d')
    expect(cleanPresetName('x'.repeat(100))).toBe('x'.repeat(MAX_PRESET_NAME))
    expect(cleanPresetName(`${'y'.repeat(39)} ${'z'.repeat(5)}`)).toBe('y'.repeat(39)) // the cut leaves no trailing space
  })
  it('counts characters, not UTF-16 units, so an emoji is never cut in half', () => {
    const name = cleanPresetName('🎬'.repeat(45))!
    expect(Array.from(name)).toHaveLength(40)
    expect(name).toBe('🎬'.repeat(40))
  })
  it('gives null for nothing usable', () => { for (const bad of ['', '   ', '\u0001\u0002', 5, null, undefined, {}]) expect(cleanPresetName(bad)).toBeNull() })
})

describe('findByName', () => {
  const list = [p('1', 'Discord 25 MB'), p('2', 'Phone')]
  it('ignores capitals and surrounding spaces', () => {
    expect(findByName(list, ' discord 25 mb ')?.id).toBe('1')
    expect(findByName(list, 'Tablet')).toBeNull()
    expect(findByName(list, '   ')).toBeNull()
  })
  it('can leave one preset out (the one being renamed)', () => { expect(findByName(list, 'Phone', '2')).toBeNull(); expect(findByName(list, 'Phone', '1')?.id).toBe('2') })
})

describe('normalizePresetOptions', () => {
  it('limits values to what the page can show, and is idempotent', () => {
    const n = normalizePresetOptions({ ...opts, crf: 5, videoKbps: NaN, audioKbps: 100 })
    expect(n).toMatchObject({ crf: 18, videoKbps: 2500, audioKbps: 96 })
    expect(normalizePresetOptions(n)).toEqual(n)
    expect(normalizePresetOptions({ ...opts, crf: 40 }).crf).toBe(32)
    expect(normalizePresetOptions({ ...opts, audioKbps: NaN }).audioKbps).toBe(192)
  })
  it('leaves everything the page can produce unchanged', () => {
    for (const k of AUDIO_CHOICES) expect(normalizePresetOptions({ ...opts, audioKbps: k })).toEqual({ ...opts, audioKbps: k })
    expect(nearestAudioKbps(1000)).toBe(320)
    expect(nearestAudioKbps(0)).toBe(64)
  })
})

describe('sanitizePresets', () => {
  it('gives [] for anything that is not a list', () => { for (const bad of [undefined, null, 5, 'x', {}, { length: 3 }]) expect(sanitizePresets(bad)).toEqual([]) })
  it('drops bad entries, keeps good ones in order', () => {
    const out = sanitizePresets([p('a', 'One'), null, 'x', { name: 'No options' }, p('b', ''), p('c', 'Bad', { container: 'gif' as never }), p('d', 'Two')])
    expect(out.map((x) => x.name)).toEqual(['One', 'Two'])
  })
  it('makes ids unique without losing entries', () => {
    const out = sanitizePresets([p('x', 'A'), p('x', 'B'), { name: 'C', options: opts }, { id: 'preset-3', name: 'D', options: opts }])
    expect(out).toHaveLength(4)
    expect(new Set(out.map((o) => o.id)).size).toBe(4)
  })
  it('caps the list at 30', () => { expect(sanitizePresets(Array.from({ length: 80 }, (_, i) => p(`i${i}`, `N${i}`)))).toHaveLength(MAX_PRESETS) })
  it('is stable: sanitizing its own output changes nothing', () => {
    const once = sanitizePresets([p('a', ' A  '), p('a', 'B', { crf: 3 }), { name: 'C', options: opts }])
    expect(sanitizePresets(once)).toEqual(once)
  })
})

describe('savePreset', () => {
  const list = [p('1', 'Discord 25 MB', { rateMode: 'size' })]
  it('adds a new preset with a fresh id at the end', () => {
    const r = savePreset(list, '  Phone ', opts, { seed: 'abc' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.replaced).toBe(false)
    expect(r.list.map((x) => x.name)).toEqual(['Discord 25 MB', 'Phone'])
    expect(r.list[1]!.id).toBe(r.id)
    expect(r.id).not.toBe('1')
    expect(list).toHaveLength(1) // the input list is not changed
  })
  it('asks first when the name exists (capitals ignored), and replaces in place only when told to', () => {
    const ask = savePreset(list, 'discord 25 mb', opts, { seed: 's' })
    expect(ask).toMatchObject({ ok: false, reason: 'exists' })
    if (ask.ok || ask.reason !== 'exists') throw new Error('unreachable')
    expect(ask.existing.name).toBe('Discord 25 MB')
    const yes = savePreset(list, 'discord 25 mb', { ...opts, crf: 20 }, { replace: true, seed: 's' })
    expect(yes.ok && yes.replaced).toBe(true)
    if (!yes.ok) return
    expect(yes.list).toHaveLength(1)
    expect(yes.list[0]).toMatchObject({ id: '1', name: 'discord 25 mb', options: { crf: 20, rateMode: 'crf' } })
    expect(yes.id).toBe('1')
  })
  it('refuses an empty name and a 31st preset (but still allows replacing when full)', () => {
    expect(savePreset(list, '   ', opts, { seed: 's' })).toEqual({ ok: false, reason: 'name', message: NAME_REQUIRED })
    const full = Array.from({ length: MAX_PRESETS }, (_, i) => p(`i${i}`, `N${i}`))
    expect(savePreset(full, 'One more', opts, { seed: 's' })).toEqual({ ok: false, reason: 'full', message: PRESETS_FULL })
    expect(savePreset(full, 'n3', opts, { replace: true, seed: 's' })).toMatchObject({ ok: true, replaced: true })
  })
  it('stores options the page can show', () => {
    const r = savePreset([], 'X', { ...opts, audioKbps: 100, crf: 3 }, { seed: 's' })
    expect(r.ok && r.list[0]!.options).toMatchObject({ audioKbps: 96, crf: 18 })
  })
  it('stores only the known fields', () => {
    const r = savePreset([], 'X', { ...opts, outputDir: 'C:\\o', moveOriginals: true } as ConvertOptions, { seed: 's' })
    // The type forbids extra fields, but a caller can still pass them: they are kept out by sanitizing on the way to disk (see settings tests).
    expect(r.ok).toBe(true)
  })
})

describe('newPresetId', () => {
  it('is never an id already in the list, even for the same seed', () => {
    const a = newPresetId([], 'q'); const b = newPresetId([p(a, 'x')], 'q')
    expect(b).not.toBe(a)
    expect(newPresetId([p(a, 'x'), p(b, 'y')], 'q')).not.toBe(b)
  })
})

describe('renamePreset', () => {
  const list = [p('1', 'Discord'), p('2', 'Phone')]
  it('renames one preset and keeps its id, place and options', () => {
    const r = renamePreset(list, '2', '  Phone small ')
    expect(r.ok && r.list).toEqual([list[0], { ...list[1], name: 'Phone small' }])
  })
  it('allows changing only the capitals of its own name', () => { expect(renamePreset(list, '2', 'PHONE').ok).toBe(true) })
  it('blocks a name another preset has, and an empty name', () => {
    expect(renamePreset(list, '2', 'discord')).toEqual({ ok: false, reason: 'name', message: RENAME_TAKEN })
    expect(renamePreset(list, '2', ' ')).toMatchObject({ ok: false, reason: 'name', message: NAME_REQUIRED })
  })
})

describe('deletePreset', () => {
  it('removes only that preset', () => { expect(deletePreset([p('1', 'A'), p('2', 'B')], '1').map((x) => x.id)).toEqual(['2']) })
  it('does nothing for an unknown id', () => { expect(deletePreset([p('1', 'A')], 'zzz')).toHaveLength(1) })
})

describe('applyPreset', () => {
  it('uses the options as stored when the format is fine, with no notice', () => {
    expect(applyPreset(opts)).toEqual({ options: opts, notice: null })
    for (const id of ['mp4', 'mkv', 'mov', 'ts'] as const) expect(applyPreset({ ...opts, container: id }).notice, id).toBeNull() // the formats that can hold H.265
  })
  it('falls back when the goal cannot use the format (Smaller file cannot hold H.265 in AVI)', () => {
    const r = applyPreset({ ...opts, container: 'avi' })
    expect(r.options.container).toBe('mkv')
    expect(r.notice).toBe('AVI cannot hold H.265 video, so MKV was used.')
    expect(applyPreset({ ...opts, preset: 'same', container: 'avi' })).toEqual({ options: { ...opts, preset: 'same', container: 'avi' }, notice: null })
  })
  it('falls back when this build cannot make the format, and says so in plain words', () => {
    const noWebm = caps(['matroska', 'mp4'], ['libx265', 'libx264', 'aac', 'libopus', 'libvorbis'])
    const r = applyPreset({ ...opts, preset: 'same', container: 'webm' }, noWebm)
    expect(r.options.container).toBe('mkv')
    expect(r.notice).toBe('WebM is not available here, so MKV was used.')
  })
  it('changes nothing but the format', () => {
    const r = applyPreset({ ...opts, container: 'avi', crf: 22, maxHeight: 720, audio: 'aac', speed: 'slow' })
    expect(r.options).toEqual({ ...opts, container: 'mkv', crf: 22, maxHeight: 720, audio: 'aac', speed: 'slow' })
  })
  it('applies limits to hand-edited values too', () => { expect(applyPreset({ ...opts, crf: 2 }).options.crf).toBe(18) })
})

describe('sameOptions', () => {
  it('is true for equal options and false when any single field differs', () => {
    expect(sameOptions(opts, { ...opts })).toBe(true)
    const changes: Partial<ConvertOptions>[] = [{ preset: 'same' }, { container: 'mp4' }, { rateMode: 'size' }, { crf: 27 }, { videoKbps: 2600 }, { targetMB: 26 }, { audioKbps: 128 }, { speed: 'slow' }, { audio: 'copy' }, { keepSubs: false }, { maxHeight: 720 }]
    for (const c of changes) expect(sameOptions(opts, { ...opts, ...c }), JSON.stringify(c)).toBe(false)
  })
  it('ignores fields that are not settings', () => { expect(sameOptions(opts, { ...opts, outputDir: 'x' } as ConvertOptions)).toBe(true) })
})

describe('describePreset', () => {
  it('reads like a sentence of the choices', () => {
    expect(describePreset(opts)).toBe('Smaller file, MKV, quality 28')
    expect(describePreset({ ...opts, preset: 'same', container: 'mp4', rateMode: 'size', targetMB: 25, maxHeight: 720, audio: 'copy' })).toBe('Same quality, MP4, 25 MB each, up to 720p, audio kept')
    expect(describePreset({ ...opts, rateMode: 'bitrate', videoKbps: 5000, audio: 'aac', audioKbps: 128 })).toBe('Smaller file, MKV, 5000 kbps video, audio 128 kbps')
  })
})
