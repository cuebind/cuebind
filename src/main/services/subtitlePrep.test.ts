import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inspectSubtitle, prepareSubtitle, previewSubtitle } from './subtitlePrep'
import { tempRoot } from './tempFiles'

const SRT = (text: string) => `1\r\n00:00:01,000 --> 00:00:03,000\r\n${text}\r\n\r\n2\r\n00:00:05,000 --> 00:00:06,000\r\nsecond\r\n`
const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'cuebind prep '))
  return { dir, root: tempRoot(dir), cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}
const latin1 = (s: string) => Buffer.from(s, 'latin1') // windows-1252 for these characters
const tempFiles = (root: string) => (existsSync(root) ? readdirSync(root) : [])

describe('prepareSubtitle', () => {
  it('UTF-8, no timing change: returns the ORIGINAL path and creates nothing', async () => {
    const t = setup()
    try {
      for (const bytes of [Buffer.from(SRT('café — Привет'), 'utf8'), Buffer.from(SRT('plain ascii'), 'utf8'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(SRT('café'), 'utf8')])]) {
        const f = join(t.dir, 'a.srt'); writeFileSync(f, bytes)
        const r = await prepareSubtitle(f, {}, t.root)
        expect(r.path).toBe(f)
        expect(r.cleanupPaths).toEqual([])
        expect(r.convertedToUtf8).toBe(false)
        expect(tempFiles(t.root)).toEqual([]) // not even the temp folder's content
      }
    } finally { t.cleanup() }
  })

  it('windows-1252: writes a UTF-8 (no BOM) copy with CRLF kept, registers it for cleanup, leaves the original byte-identical', async () => {
    const t = setup()
    try {
      const f = join(t.dir, 'Show.es.srt'), orig = latin1(SRT('caf\u00e9, se\u00f1or'))
      writeFileSync(f, orig)
      const r = await prepareSubtitle(f, {}, t.root)
      expect(r.path).not.toBe(f)
      expect(r.path.startsWith(t.root)).toBe(true)
      expect(r.path.endsWith('.srt')).toBe(true)
      expect(r.cleanupPaths).toEqual([r.path])
      expect(r.convertedToUtf8).toBe(true)
      expect(r.usedEncoding).toBe('windows-1252')
      const out = readFileSync(r.path)
      expect(out.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(false) // no BOM
      expect(out.toString('utf8')).toBe(SRT('café, señor'))
      expect(out.includes(Buffer.from('\r\n'))).toBe(true)
      expect(readFileSync(f).equals(orig)).toBe(true)
    } finally { t.cleanup() }
  })

  it('UTF-16 with a BOM is converted', async () => {
    const t = setup()
    try {
      const f = join(t.dir, 'u16.srt')
      writeFileSync(f, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(SRT('Привет'), 'utf16le')]))
      const r = await prepareSubtitle(f, {}, t.root)
      expect(r.usedEncoding).toBe('utf-16le')
      expect(readFileSync(r.path, 'utf8')).toBe(SRT('Привет'))
    } finally { t.cleanup() }
  })

  it('a manual encoding choice overrides detection', async () => {
    const t = setup()
    try {
      const f = join(t.dir, 'x.srt'); writeFileSync(f, Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]))
      const r = await prepareSubtitle(f, { encoding: 'windows-1251' }, t.root) // Cyrillic reading of 0xE9 is "й"
      expect(readFileSync(r.path, 'utf8')).toBe('cafй\n')
    } finally { t.cleanup() }
  })

  it('UTF-8 with timing: makes a copy (UTF-8 bytes unchanged apart from the times)', async () => {
    const t = setup()
    try {
      const f = join(t.dir, 'a.srt'); writeFileSync(f, SRT('café'))
      const r = await prepareSubtitle(f, { offsetMs: 1500 }, t.root)
      expect(r.retimed).toBe(true); expect(r.convertedToUtf8).toBe(false)
      expect(readFileSync(r.path, 'utf8')).toBe(SRT('café').replace('00:00:01,000 --> 00:00:03,000', '00:00:02,500 --> 00:00:04,500').replace('00:00:05,000 --> 00:00:06,000', '00:00:06,500 --> 00:00:07,500'))
      expect((await prepareSubtitle(f, { offsetMs: 0, speedFactor: 1 }, t.root)).path).toBe(f)
      expect((await prepareSubtitle(f, { speedFactor: 999 }, t.root)).path).toBe(f) // nonsense speed is ignored
    } finally { t.cleanup() }
  })

  it('reports dropped lines, and works for ASS', async () => {
    const t = setup()
    try {
      const f = join(t.dir, 'a.ass')
      writeFileSync(f, '[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.00,0:00:02.00,D,gone\nDialogue: 0,0:00:10.00,0:00:12.00,D,kept\n')
      const r = await prepareSubtitle(f, { offsetMs: -5000 }, t.root)
      expect(r.dropped).toBe(1)
      expect(readFileSync(r.path, 'utf8')).toBe('[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:05.00,0:00:07.00,D,kept\n')
    } finally { t.cleanup() }
  })

  it('timing is not applied to a file type it cannot handle, and a missing file throws', async () => {
    const t = setup()
    try {
      const f = join(t.dir, 'a.txt'); writeFileSync(f, 'hello')
      expect((await prepareSubtitle(f, { offsetMs: 1000 }, t.root)).path).toBe(f)
      await expect(prepareSubtitle(join(t.dir, 'missing.srt'), {}, t.root)).rejects.toThrow()
    } finally { t.cleanup() }
  })

  it('refuses absurdly large files', async () => {
    const t = setup()
    try {
      const f = join(t.dir, 'big.srt'); writeFileSync(f, Buffer.alloc(21 * 1024 * 1024, 0x61))
      expect(statSync(f).size).toBeGreaterThan(20 * 1024 * 1024)
      await expect(prepareSubtitle(f, {}, t.root)).rejects.toThrow(/too large/)
    } finally { t.cleanup() }
  })
})

describe('inspect and preview', () => {
  it('inspect names the detected encoding and says whether a conversion is needed', async () => {
    const t = setup()
    try {
      const a = join(t.dir, 'a.es.srt'); writeFileSync(a, latin1(SRT('caf\u00e9')))
      const b = join(t.dir, 'b.srt'); writeFileSync(b, SRT('plain'))
      expect(await inspectSubtitle(a)).toMatchObject({ encoding: 'windows-1252', needsConversion: true })
      expect(await inspectSubtitle(b)).toMatchObject({ encoding: 'utf-8', needsConversion: false, confidence: 'certain' })
      expect(await inspectSubtitle(join(t.dir, 'nope.srt'))).toBeNull()
    } finally { t.cleanup() }
  })
  it('preview shows garbled old text next to fixed new text, with new times', async () => {
    const t = setup()
    try {
      const a = join(t.dir, 'a.srt'); writeFileSync(a, latin1(SRT('caf\u00e9')))
      const p = (await previewSubtitle(a, { encoding: 'auto', offsetMs: 1000, speedFactor: 1 }))!
      expect(p.cues).toHaveLength(2)
      expect(p.cues[0]).toMatchObject({ oldText: 'caf\ufffd', newText: 'café', oldStart: '0:00:01.000', newStart: '0:00:02.000' })
      expect(p.timingSupported).toBe(true)
      const forced = (await previewSubtitle(a, { encoding: 'windows-1251', offsetMs: 0, speedFactor: 1 }))!
      expect(forced.cues[0]!.newText).toBe('cafй')
      expect((await previewSubtitle(join(t.dir, 'nope.srt'), { encoding: 'auto', offsetMs: 0, speedFactor: 1 }))).toBeNull()
    } finally { t.cleanup() }
  })
})
