import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_TEMPLATES } from '@shared/nameTemplate'
import { outputPathFor, resolutionLabel } from './outputNames'

const NOW = new Date(2026, 10, 21)

describe('outputPathFor', () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'cuebind names '))

  it('default templates give the same names as before templates existed', async () => {
    const dir = tmp()
    try {
      const input = join('/videos', 'Show.S01E02.1080p.mkv')
      const mk = (op: 'subtitlesSoft' | 'subtitlesBurned' | 'convert', preset?: string) =>
        outputPathFor({ op, input, dir, ext: '.mkv', taken: new Set(), fields: { preset } })
      expect(await mk('subtitlesSoft')).toBe(join(dir, 'Show.S01E02.1080p_subbed.mkv'))
      expect(await mk('subtitlesBurned')).toBe(join(dir, 'Show.S01E02.1080p_burned.mkv'))
      for (const p of ['h265', 'converted']) expect(await mk('convert', p)).toBe(join(dir, `Show.S01E02.1080p_${p}.mkv`))
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('{format} defaults to the extension, and an explicit format wins (MPEG files end in .mpg)', async () => {
    const dir = tmp()
    try {
      const templates = { ...DEFAULT_TEMPLATES, tracks: '{name}.{format}', convertFormat: '{name}_{format}' }
      expect(await outputPathFor({ op: 'tracks', templates, input: '/v/A.mkv', dir, ext: '.AVI', taken: new Set() })).toBe(join(dir, 'A.avi.AVI'))
      expect(await outputPathFor({ op: 'convertFormat', templates, input: '/v/A.mkv', dir, ext: '.mpg', taken: new Set(), fields: { format: 'mpeg' } })).toBe(join(dir, 'A_mpeg.mpg'))
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('Change format default gives the same name as the old Same quality name', async () => {
    const dir = tmp()
    try {
      expect(await outputPathFor({ op: 'convertFormat', input: '/v/Show.mkv', dir, ext: '.avi', taken: new Set(), fields: { preset: 'converted' } })).toBe(join(dir, 'Show_converted.avi'))
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('uses the custom template, episode and date tokens', async () => {
    const dir = tmp()
    try {
      const templates = { ...DEFAULT_TEMPLATES, trim: '{name} - {episode} [{resolution}] {date}' }
      const p = await outputPathFor({ op: 'trim', templates, input: '/v/Show S02E10.mkv', dir, ext: '.mkv', taken: new Set(), fields: { resolution: '' }, now: NOW })
      expect(p).toBe(join(dir, 'Show S02E10 - S02E10 2026-11-21.mkv'))
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('keeps names unique inside one batch and against files on disk', async () => {
    const dir = tmp()
    try {
      const taken = new Set<string>()
      const same = () => outputPathFor({ op: 'tracks', input: '/a/x.mkv', dir, ext: '.mkv', taken })
      expect(await same()).toBe(join(dir, 'x_tracks.mkv'))
      expect(await same()).toBe(join(dir, 'x_tracks (2).mkv'))
      // A template that drops {name} makes every file collide; they still all get distinct names.
      const templates = { ...DEFAULT_TEMPLATES, tracks: 'fixed' }
      const names = new Set<string>()
      const t2 = new Set<string>()
      for (const n of ['a', 'b', 'c']) names.add(await outputPathFor({ op: 'tracks', templates, input: `/v/${n}.mkv`, dir, ext: '.mkv', taken: t2 }))
      expect(names.size).toBe(3)
      // Existing file on disk is never reused
      writeFileSync(join(dir, 'y_tracks.mkv'), '')
      expect(await outputPathFor({ op: 'tracks', input: '/a/y.mkv', dir, ext: '.mkv', taken: new Set() })).toBe(join(dir, 'y_tracks (2).mkv'))
      // Windows is case-insensitive
      const t3 = new Set<string>()
      await outputPathFor({ op: 'tracks', templates: { ...DEFAULT_TEMPLATES, tracks: '{name}' }, input: '/a/Z.mkv', dir, ext: '.mkv', taken: t3 })
      expect(await outputPathFor({ op: 'tracks', templates: { ...DEFAULT_TEMPLATES, tracks: '{name}' }, input: '/a/z.mkv', dir, ext: '.mkv', taken: t3 })).toBe(join(dir, 'z (2).mkv'))
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('keeps the whole path under 240 characters, even with a long name and a deep folder', async () => {
    const dir = tmp()
    try {
      const deep = join(dir, 'x'.repeat(60), 'y'.repeat(60))
      const input = `/v/${'n'.repeat(300)}.mkv`
      const taken = new Set<string>()
      const a = await outputPathFor({ op: 'convert', input, dir: deep, ext: '.mkv', taken, fields: { preset: 'h265' } })
      const b = await outputPathFor({ op: 'convert', input, dir: deep, ext: '.mkv', taken, fields: { preset: 'h265' } })
      expect(a).not.toBe(b)
      expect(a.length).toBeLessThanOrEqual(240)
      expect(b.length).toBeLessThanOrEqual(240) // the " (2)" suffix still fits
      expect(a.endsWith('_h265.mkv')).toBe(true)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('resolutionLabel', () => {
    expect(resolutionLabel(1080)).toBe('1080p'); expect(resolutionLabel(null)).toBe(''); expect(resolutionLabel(0)).toBe('')
  })
})
