import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TEMPLATES, formatDate, formatEpisode, maxStemLength, renderName, sanitizeTemplates, unknownTokens, validateTemplate,
  type NameContext
} from './nameTemplate'

const ctx = (o: Partial<NameContext> = {}): NameContext => ({ operation: 'convert', name: 'Show S01E02', ...o })

describe('defaults reproduce the names Cuebind used before templates', () => {
  it('subtitles', () => {
    expect(renderName(DEFAULT_TEMPLATES.subtitlesSoft, ctx({ operation: 'subtitlesSoft' }))).toBe('Show S01E02_subbed')
    expect(renderName(DEFAULT_TEMPLATES.subtitlesBurned, ctx({ operation: 'subtitlesBurned' }))).toBe('Show S01E02_burned')
  })
  it('convert: h265 / converted', () => {
    for (const preset of ['h265', 'converted']) expect(renderName(DEFAULT_TEMPLATES.convert, ctx({ preset }))).toBe(`Show S01E02_${preset}`)
  })
  it('keeps odd but legal original names untouched (brackets, commas, unicode, leading space, double dots)', () => {
    for (const name of ['Épisode [1], part 2', ' lead', 'a..b', '(x) {y}'.replace(/[{}]/g, ''), 'ünï çödé', 'a [] b', '日本語 テスト', 'trail ']) {
      expect(renderName('{name}_subbed', ctx({ name }))).toBe(`${name}_subbed`)
    }
  })
})

describe('tokens', () => {
  it('fills every token', () => {
    const full = ctx({ resolution: '1080p', vcodec: 'hevc', format: 'avi', episode: 'S01E02', lang: 'eng+spa', mode: 'soft', preset: 'h265', crf: '24', bitrate: '2500k', date: '2026-11-21' })
    expect(renderName('{name} {resolution} {vcodec} {format} {episode} {lang} {mode} {preset} {crf} {bitrate} {date}', full))
      .toBe('Show S01E02 1080p hevc avi S01E02 eng+spa soft h265 24 2500k 2026-11-21')
  })
  it('accepts upper case and inner spaces in token names', () => {
    expect(renderName('{ NAME }-{Date}', ctx({ date: '2026-01-02' }))).toBe('Show S01E02-2026-01-02')
  })
  it('unknown tokens are an error', () => {
    expect(() => renderName('{name}{nope}', ctx())).toThrow(/nope/)
    expect(unknownTokens('{name}{a}{b}{a}')).toEqual(['a', 'b'])
    expect(validateTemplate('{name} {oops}')).toBe('Unknown item: {oops}')
    expect(validateTemplate('{x}{y}')).toBe('Unknown items: {x}, {y}')
    expect(validateTemplate('{name}_{date}')).toBeNull()
  })
  it('stray single braces are plain text', () => {
    expect(renderName('{name} {', ctx())).toBe('Show S01E02 {')
    expect(validateTemplate('a } b')).toBeNull()
  })
  it('formats episodes and dates', () => {
    expect(formatEpisode({ season: 1, episode: 2 })).toBe('S01E02')
    expect(formatEpisode({ season: null, episode: 5 })).toBe('E05')
    expect(formatEpisode(null)).toBe('')
    expect(formatDate(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('empty tokens remove their orphaned brackets and separators', () => {
  it('brackets', () => {
    expect(renderName('{name} [{resolution}]', ctx({ name: 'name' }))).toBe('name')
    expect(renderName('{name} ({resolution})', ctx({ name: 'name' }))).toBe('name')
    expect(renderName('{name} [{resolution}] [{vcodec}]', ctx({ name: 'name', vcodec: 'h264' }))).toBe('name [h264]')
    expect(renderName('[{resolution}] {name}', ctx({ name: 'name' }))).toBe('name')
    expect(renderName('{name} [{resolution} {vcodec}]', ctx({ name: 'name', vcodec: 'h264' }))).toBe('name [h264]')
    expect(renderName('{name} [ {resolution} - {vcodec} ]', ctx({ name: 'name' }))).toBe('name')
  })
  it('separators', () => {
    expect(renderName('{name} - {episode}', ctx({ name: 'name' }))).toBe('name')
    expect(renderName('{name}_{episode}_{resolution}', ctx({ name: 'name', resolution: '720p' }))).toBe('name_720p')
    expect(renderName('{name}.{lang}', ctx({ name: 'name' }))).toBe('name')
    expect(renderName('{episode} - {name}', ctx({ name: 'name' }))).toBe('name')
    expect(renderName('{name} - {episode} - {lang}', ctx({ name: 'name', lang: 'eng' }))).toBe('name - eng')
  })
  it('does not touch separators that are not next to an empty token', () => {
    expect(renderName('{name} - {resolution}', ctx({ name: 'a - b', resolution: '1080p' }))).toBe('a - b - 1080p')
  })
  it('an empty result falls back to the default template of the operation', () => {
    expect(renderName('{episode}', ctx({ operation: 'trim', name: 'clip' }))).toBe('clip_trimmed')
    expect(renderName('<>:"/\\|?*', ctx({ operation: 'subtitlesBurned', name: 'clip' }))).toBe('clip_burned')
    expect(renderName('[{lang}]', ctx({ operation: 'tracks', name: 'clip' }))).toBe('clip_tracks')
  })
})

describe('Windows safety', () => {
  it('removes forbidden and control characters', () => {
    expect(renderName('a<b>c:d"e/f\\g|h?i*j\u0007k\u0000l', ctx())).toBe('abcdefghijkl')
    expect(renderName('{name}_x', ctx({ name: 'a:b?c' }))).toBe('abc_x')
  })
  it('strips trailing dots and spaces', () => {
    expect(renderName('{name}. . ', ctx({ name: 'x' }))).toBe('x')
    expect(renderName('{name}...', ctx({ name: 'x' }))).toBe('x')
  })
  it('avoids reserved device names', () => {
    for (const r of ['CON', 'prn', 'Aux', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9']) {
      const out = renderName(r, ctx())
      expect(out).toBe(`${r}_`)
    }
    expect(renderName('con.en', ctx())).toBe('con_.en')
    expect(renderName('console', ctx())).toBe('console') // only exact device names
    expect(renderName('COM10', ctx())).toBe('COM10')
  })
  it('keeps unicode and spaces', () => {
    expect(renderName('{name} – ünï', ctx({ name: 'Фильм 日本語' }))).toBe('Фильм 日本語 – ünï')
  })
})

describe('length', () => {
  it('maxStemLength keeps the whole path under 240', () => {
    const dir = 'C:\\Users\\me\\Videos\\Output'
    const max = maxStemLength(dir, '.mkv')
    expect(dir.length + 1 + max + '.mkv'.length + ' (99)'.length).toBeLessThanOrEqual(240)
    expect(maxStemLength('x'.repeat(300), '.mkv')).toBeGreaterThanOrEqual(20)
  })
  it('shortens {name} and keeps the suffix', () => {
    const out = renderName('{name}_{preset}', ctx({ name: 'x'.repeat(400), preset: 'h265', maxLength: 50 }))
    expect(out).toHaveLength(50)
    expect(out.endsWith('_h265')).toBe(true)
  })
  it('never splits an emoji', () => {
    const out = renderName('{name}', ctx({ name: '😀'.repeat(40), maxLength: 21 }))
    expect(out).toBe('😀'.repeat(10))
    expect([...out].every((c) => c === '😀')).toBe(true)
  })
  it('caps a long literal template too', () => {
    expect(renderName('y'.repeat(500), ctx({ maxLength: 60 }))).toHaveLength(60)
  })
})

describe('batch uniqueness inputs', () => {
  it('same inputs give the same name, so callers must de-duplicate (uniqueOutput does)', () => {
    const a = renderName('{name}_{preset}', ctx({ preset: 'h265' }))
    expect(renderName('{name}_{preset}', ctx({ preset: 'h265' }))).toBe(a)
  })
})

describe('sanitizeTemplates', () => {
  it('keeps valid, repairs the rest', () => {
    const s = sanitizeTemplates({ convert: '{name} [{resolution}]', trim: '{bogus}', tracks: 5, subtitlesSoft: '   ', subtitlesBurned: 'x'.repeat(300) })
    expect(s).toEqual({ ...DEFAULT_TEMPLATES, convert: '{name} [{resolution}]' })
    expect(sanitizeTemplates(undefined)).toEqual(DEFAULT_TEMPLATES)
  })
})

describe('sampleContext', () => {
  it('default templates render the sample file as expected', async () => {
    const { sampleContext, TEMPLATE_OPS } = await import('./nameTemplate')
    const out = Object.fromEntries(TEMPLATE_OPS.map((op) => [op, renderName(DEFAULT_TEMPLATES[op], sampleContext(op, new Date(2026, 0, 1)))]))
    expect(out).toEqual({
      subtitlesSoft: 'My Show S01E02_subbed', subtitlesBurned: 'My Show S01E02_burned', convert: 'My Show S01E02_h265',
      convertFormat: 'My Show S01E02_converted', tracks: 'My Show S01E02_tracks', trim: 'My Show S01E02_trimmed', audio: 'My Show S01E02_audio'
    })
  })
})

describe('{format} token and the Change format operation', () => {
  it('{format} is a known token, with a help text', async () => {
    const { TOKENS, TOKEN_HELP } = await import('./nameTemplate')
    expect(TOKENS).toContain('format')
    expect(TOKEN_HELP.format).toMatch(/mp4|avi/)
    expect(validateTemplate('{name}.{format}')).toBeNull()
  })
  it('renders the format, and leaves no orphans when it is empty', () => {
    expect(renderName('{name} [{format}]', ctx({ name: 'a', format: 'avi' }))).toBe('a [avi]')
    expect(renderName('{name} [{format}]', ctx({ name: 'a' }))).toBe('a')
    expect(renderName('{name}_{format}', ctx({ name: 'a', format: 'mpeg' }))).toBe('a_mpeg')
  })
  it('Change format defaults to {name}_converted, which is the old name for Same quality', async () => {
    const { TEMPLATE_LABELS, TEMPLATE_OPS, TEMPLATE_NOTES } = await import('./nameTemplate')
    expect(DEFAULT_TEMPLATES.convertFormat).toBe('{name}_converted')
    expect(TEMPLATE_LABELS.convertFormat).toBe('Change format')
    expect(TEMPLATE_OPS).toContain('convertFormat')
    expect(TEMPLATE_NOTES.convertFormat).toBeTruthy()
    // the existing convert default is untouched
    expect(DEFAULT_TEMPLATES.convert).toBe('{name}_{preset}')
  })
  it('an empty Change format pattern falls back to its own default', () => {
    expect(renderName('{resolution}', ctx({ operation: 'convertFormat', name: 'Show' }))).toBe('Show_converted')
  })
  it('settings saved before this operation existed get its default, and keep the others', () => {
    const old = { subtitlesSoft: '{name}_s', subtitlesBurned: '{name}_burned', convert: '{name} x', tracks: '{name}_tracks', trim: '{name}_trimmed' }
    const t = sanitizeTemplates(old)
    expect(t.convertFormat).toBe('{name}_converted')
    expect(t.convert).toBe('{name} x')
    expect(sanitizeTemplates({ ...old, convertFormat: '{name}.{format}' }).convertFormat).toBe('{name}.{format}')
    expect(sanitizeTemplates({ ...old, convertFormat: '{nope}' }).convertFormat).toBe('{name}_converted')
  })
})

describe('the Extract audio operation', () => {
  it('has a default, a label and a plain note', async () => {
    const { TEMPLATE_LABELS, TEMPLATE_OPS, TEMPLATE_NOTES } = await import('./nameTemplate')
    expect(DEFAULT_TEMPLATES.audio).toBe('{name}_audio')
    expect(TEMPLATE_LABELS.audio).toBe('Extract audio')
    expect(TEMPLATE_OPS).toContain('audio')
    expect(TEMPLATE_NOTES.audio).toMatch(/\{format\}/)
  })
  it('{format} can name the new file type, and picture items stay empty without leaving gaps', () => {
    expect(renderName('{name} [{resolution}] {format}', ctx({ operation: 'audio', name: 'Show', format: 'm4a' }))).toBe('Show m4a')
  })
  it('an empty pattern falls back to {name}_audio', () => {
    expect(renderName('{episode}', ctx({ operation: 'audio', name: 'clip' }))).toBe('clip_audio')
  })
})
