import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { VIDEO_EXT } from '@shared/inputFormats'
import { scanPaths } from './files'

describe('scanPaths', () => {
  it('finds every accepted type in a folder tree (unicode and spaces, any case), and ignores the rest', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind scan ü '))
    try {
      mkdirSync(join(dir, 'Sub Folder'))
      for (const e of VIDEO_EXT) writeFileSync(join(dir, e === 'mkv' ? 'Clip ü.MKV' : `clip ${e}.${e}`), '')
      writeFileSync(join(dir, 'Sub Folder', 'deep.FLV'), '')
      writeFileSync(join(dir, 'a.srt'), '')
      for (const junk of ['notes.txt', 'photo.jpg', 'movie.divx', 'x.mp3', '.mkv']) writeFileSync(join(dir, junk), '')
      const r = await scanPaths([dir])
      expect(r.videos).toHaveLength(VIDEO_EXT.length + 1)
      expect(r.videos.some((v) => v.endsWith('deep.FLV'))).toBe(true)
      expect(r.subtitles).toHaveLength(1)
      expect(r.videos.some((v) => /notes|photo|divx|mp3|[\\/]\.mkv$/.test(v))).toBe(false)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('accepts single files, de-duplicates, and skips missing paths without failing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuebind scan '))
    try {
      const f = join(dir, 'a.vob'); writeFileSync(f, '')
      const r = await scanPaths([f, f, join(dir, 'missing.mkv')])
      expect(r.videos).toEqual([f])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
