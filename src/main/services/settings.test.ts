import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SettingsStore, sanitizeSettings } from './settings'

describe('sanitizeSettings', () => {
  it('fills in defaults for anything missing or the wrong type', () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    expect(sanitizeSettings('nonsense')).toEqual(DEFAULT_SETTINGS)
    expect(sanitizeSettings({ theme: 'purple', openFolderWhenDone: 'yes', defaultOutputDir: 5 })).toEqual(DEFAULT_SETTINGS)
  })
  it('keeps valid values and drops unknown keys', () => {
    const s = sanitizeSettings({ theme: 'dark', defaultOutputDir: 'C:\\Out', openFolderWhenDone: true, notifyWhenDone: false, showThumbnails: false, showTechnicalDetails: true, evil: 1 })
    expect(s).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', defaultOutputDir: 'C:\\Out', openFolderWhenDone: true, notifyWhenDone: false, showThumbnails: false, showTechnicalDetails: true })
  })
  it('pins concurrency to 1 in this version', () => {
    expect(sanitizeSettings({ concurrency: 8 }).concurrency).toBe(1)
    expect(sanitizeSettings({ concurrency: 0 }).concurrency).toBe(1)
    expect(sanitizeSettings({ concurrency: NaN }).concurrency).toBe(1)
  })
})

it('hides technical details by default', () => {
  expect(DEFAULT_SETTINGS.showTechnicalDetails).toBe(false)
  expect(sanitizeSettings({ showTechnicalDetails: 'yes' }).showTechnicalDetails).toBe(false)
})

describe('SettingsStore', () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'cuebind settings '))

  it('starts with defaults when there is no file', () => {
    const dir = tmp()
    try { expect(new SettingsStore(join(dir, 'settings.json')).get()).toEqual(DEFAULT_SETTINGS) }
    finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('saves changes and reads them back in a new instance', () => {
    const dir = tmp(), file = join(dir, 'nested', 'settings.json') // folder is created on demand
    try {
      const a = new SettingsStore(file)
      expect(a.update({ theme: 'light', defaultOutputDir: 'D:\\Subbed' }).theme).toBe('light')
      const b = new SettingsStore(file)
      expect(b.get()).toEqual({ ...DEFAULT_SETTINGS, theme: 'light', defaultOutputDir: 'D:\\Subbed' })
      expect(JSON.parse(readFileSync(file, 'utf8')).theme).toBe('light')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('recovers from a corrupt file and rejects bad updates', () => {
    const dir = tmp(), file = join(dir, 'settings.json')
    try {
      writeFileSync(file, '{ this is not json')
      const s = new SettingsStore(file)
      expect(s.get()).toEqual(DEFAULT_SETTINGS)
      s.update({ theme: 'nope' as never })
      expect(s.get().theme).toBe('system')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('name templates in settings', () => {
  it('a settings file from 0.4.0 (no Extract audio pattern) loads with its default and keeps the rest', () => {
    const s = sanitizeSettings({ nameTemplates: { convert: '{name} [{resolution}]', convertFormat: '{name}_conv' } })
    expect(s.nameTemplates.audio).toBe('{name}_audio')
    expect(s.nameTemplates.convert).toBe('{name} [{resolution}]'); expect(s.nameTemplates.convertFormat).toBe('{name}_conv')
    expect(DEFAULT_SETTINGS.nameTemplates.audio).toBe('{name}_audio')
  })
  it('keeps a custom Extract audio pattern, rejects an invalid one', () => {
    expect(sanitizeSettings({ nameTemplates: { audio: '{name} ({format})' } }).nameTemplates.audio).toBe('{name} ({format})')
    expect(sanitizeSettings({ nameTemplates: { audio: '{oops}' } }).nameTemplates.audio).toBe('{name}_audio')
    expect(sanitizeSettings({ nameTemplates: { audio: 7 } }).nameTemplates.audio).toBe('{name}_audio')
  })
  it('default to the legacy file name patterns', () => {
    expect(DEFAULT_SETTINGS.nameTemplates).toMatchObject({ subtitlesSoft: '{name}_subbed', subtitlesBurned: '{name}_burned', convert: '{name}_{preset}', convertFormat: '{name}_converted' })
  })
  it('a settings file from 0.3.0 (no Change format pattern) loads with its default and keeps the rest', () => {
    const s = sanitizeSettings({ nameTemplates: { convert: '{name} [{resolution}]', trim: '{name}_cut' } })
    expect(s.nameTemplates.convertFormat).toBe('{name}_converted')
    expect(s.nameTemplates.convert).toBe('{name} [{resolution}]')
    expect(s.nameTemplates.trim).toBe('{name}_cut')
  })
  it('keeps a custom Change format pattern with {format}, rejects an invalid one', () => {
    expect(sanitizeSettings({ nameTemplates: { convertFormat: '{name} ({format})' } }).nameTemplates.convertFormat).toBe('{name} ({format})')
    expect(sanitizeSettings({ nameTemplates: { convertFormat: '{oops}' } }).nameTemplates.convertFormat).toBe('{name}_converted')
  })
  it('keeps valid templates, repairs invalid ones per operation', () => {
    const s = sanitizeSettings({ nameTemplates: { convert: '{name} [{resolution}]', trim: '{nope}', tracks: 3 } })
    expect(s.nameTemplates.convert).toBe('{name} [{resolution}]')
    expect(s.nameTemplates.trim).toBe(DEFAULT_SETTINGS.nameTemplates.trim)
    expect(s.nameTemplates.tracks).toBe(DEFAULT_SETTINGS.nameTemplates.tracks)
  })
  it('survive a save and reload, and an old settings file without them gets defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind tpl ')), file = join(dir, 's.json')
    try {
      new SettingsStore(file).update({ nameTemplates: { ...DEFAULT_SETTINGS.nameTemplates, trim: '{name}_cut' } })
      expect(new SettingsStore(file).get().nameTemplates.trim).toBe('{name}_cut')
      writeFileSync(file, JSON.stringify({ theme: 'dark' }))
      expect(new SettingsStore(file).get().nameTemplates).toEqual(DEFAULT_SETTINGS.nameTemplates)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('saved presets in settings', () => {
  const opts = { preset: 'smaller', container: 'mkv', rateMode: 'size', crf: 28, videoKbps: 2500, targetMB: 25, audioKbps: 128, speed: 'medium', audio: 'auto', keepSubs: true, maxHeight: 720 }
  const entry = (name: unknown, over: Record<string, unknown> = {}, id: unknown = undefined) => ({ id, name, options: { ...opts, ...over } })
  const ids = (s: ReturnType<typeof sanitizeSettings>) => s.convertPresets.map((p) => p.id)

  it('is empty by default, and an old settings file without the field gets none', () => {
    expect(DEFAULT_SETTINGS.convertPresets).toEqual([])
    expect(sanitizeSettings({ theme: 'dark' }).convertPresets).toEqual([])
    expect(sanitizeSettings({ convertPresets: 'nope' }).convertPresets).toEqual([])
    expect(sanitizeSettings({ convertPresets: { a: 1 } }).convertPresets).toEqual([])
  })
  it('keeps a valid preset with every field', () => {
    const [p] = sanitizeSettings({ convertPresets: [entry('Discord 25 MB', {}, 'abc')] }).convertPresets
    expect(p).toEqual({ id: 'abc', name: 'Discord 25 MB', options: opts })
  })
  it('runs the options through the same checks as a convert request (bad shapes are dropped, numbers limited)', () => {
    const bad = [entry('a', { container: 'gif' }), entry('b', { preset: 'best' }), entry('c', { speed: 'warp' }), entry('d', { audio: 'dts' }), entry('e', { rateMode: 'vbr' }), entry('f', { keepSubs: 'yes' }), { id: 'x', name: 'g', options: null }, { id: 'y', name: 'h' }]
    expect(sanitizeSettings({ convertPresets: bad }).convertPresets).toEqual([])
    const s = sanitizeSettings({ convertPresets: [entry('Wild', { crf: 99, targetMB: 1e9, videoKbps: -5, audioKbps: 100, maxHeight: 999 })] })
    expect(s.convertPresets[0]!.options).toMatchObject({ crf: 32, targetMB: 100_000, videoKbps: 200, audioKbps: 96, maxHeight: null })
  })
  it('never carries an output folder, a file list or a destructive choice, even if the file has one', () => {
    const [p] = sanitizeSettings({ convertPresets: [{ name: 'Sneaky', options: { ...opts, outputDir: 'C:\\Out', inputs: ['a.mkv'], moveOriginals: true, deleteOriginals: true } }] }).convertPresets
    expect(Object.keys(p!.options).sort()).toEqual(Object.keys(opts).sort())
    expect(JSON.stringify(p)).not.toMatch(/outputDir|inputs|moveOriginals|deleteOriginals/)
  })
  it('trims names to 1 to 40 characters and drops entries with no usable name', () => {
    const s = sanitizeSettings({ convertPresets: [entry('   Spaced   out\tname  '), entry('x'.repeat(60)), entry('   '), entry(''), entry(5), entry(undefined), entry('😀'.repeat(50))] })
    expect(s.convertPresets.map((p) => p.name)).toEqual(['Spaced out name', 'x'.repeat(40), '😀'.repeat(40)])
  })
  it('keeps ids unique: a missing, empty or repeated id gets a new one and the entry is kept', () => {
    const s = sanitizeSettings({ convertPresets: [entry('A', {}, 'same'), entry('B', {}, 'same'), entry('C'), entry('D', {}, ''), entry('E', {}, 42), entry('F', {}, 'z'.repeat(100))] })
    expect(s.convertPresets.map((p) => p.name)).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(new Set(ids(s)).size).toBe(6)
    expect(ids(s)[0]).toBe('same')
    expect(ids(s).every((id) => id.length >= 1 && id.length <= 64)).toBe(true)
  })
  it('keeps at most 30, counting only valid entries', () => {
    const many = [entry('broken', { container: 'gif' }), ...Array.from({ length: 45 }, (_, i) => entry(`Preset ${i + 1}`))]
    const s = sanitizeSettings({ convertPresets: many })
    expect(s.convertPresets).toHaveLength(30)
    expect(s.convertPresets[0]!.name).toBe('Preset 1')
    expect(s.convertPresets[29]!.name).toBe('Preset 30')
    expect(new Set(ids(s)).size).toBe(30)
  })
  it('survives a hand-edited, partly broken file: good presets stay, bad ones go, the rest of the settings are untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind presets ')), file = join(dir, 'settings.json')
    try {
      writeFileSync(file, JSON.stringify({
        theme: 'dark', defaultOutputDir: 'D:\\Out',
        convertPresets: [entry('Good', {}, 'g1'), null, 7, 'text', [], { id: 'g1', name: 'Dup id', options: opts }, entry('Bad format', { container: 'exe' }), { name: 'No options' }, entry('Also good', { rateMode: 'crf', crf: 22 }, 'g2')]
      }))
      const s = new SettingsStore(file).get()
      expect(s.theme).toBe('dark'); expect(s.defaultOutputDir).toBe('D:\\Out')
      expect(s.convertPresets.map((p) => p.name)).toEqual(['Good', 'Dup id', 'Also good'])
      expect(new Set(s.convertPresets.map((p) => p.id)).size).toBe(3)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('survives a save and reload, and a later update of another setting does not touch them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind presets ')), file = join(dir, 'settings.json')
    try {
      const a = new SettingsStore(file)
      a.update({ convertPresets: [{ id: 'k1', name: 'Phone', options: opts as never }] })
      a.update({ theme: 'light' })
      const b = new SettingsStore(file).get()
      expect(b.theme).toBe('light')
      expect(b.convertPresets).toEqual([{ id: 'k1', name: 'Phone', options: opts }])
      expect(JSON.parse(readFileSync(file, 'utf8')).convertPresets).toHaveLength(1)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('a settings update that sends bad presets cannot store them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind presets ')), file = join(dir, 'settings.json')
    try {
      const s = new SettingsStore(file)
      s.update({ convertPresets: [{ id: 'a', name: 'ok', options: opts as never }, { id: 'b', name: 'bad', options: { ...opts, container: 'x' } as never }] })
      expect(s.get().convertPresets.map((p) => p.name)).toEqual(['ok'])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
