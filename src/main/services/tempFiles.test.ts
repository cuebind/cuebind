import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTempDir, createTempFile, isInside, removeOwned, sweepStaleTemp, tempPath, tempRoot } from './tempFiles'

const base = () => mkdtempSync(join(tmpdir(), 'cuebind temp test '))

describe('temp files', () => {
  it('uses a Cuebind subfolder of the temp folder', () => {
    expect(tempRoot('/x/tmp')).toBe(join('/x/tmp', 'Cuebind'))
  })
  it('makes unique files in the folder, creating it on demand', async () => {
    const b = base(), root = tempRoot(b)
    try {
      const a = await createTempFile('.srt', 'one', root), c = await createTempFile('.srt', 'two', root)
      expect(a).not.toBe(c)
      expect(a.startsWith(root)).toBe(true)
      expect(a.endsWith('.srt')).toBe(true)
      expect(readFileSync(a, 'utf8')).toBe('one')
      const dir = await createTempDir(root)
      expect(existsSync(dir)).toBe(true)
      expect(existsSync(await tempPath('.png', root))).toBe(false) // path only, nothing written
    } finally { rmSync(b, { recursive: true, force: true }) }
  })
  it('removeOwned deletes only what is inside the folder', async () => {
    const b = base(), root = tempRoot(b)
    try {
      const mine = await createTempFile('.srt', 'x', root)
      const theirs = join(b, 'original.srt'); writeFileSync(theirs, 'keep me')
      await removeOwned([mine, theirs, join(root, '..', 'original.srt'), root], root)
      expect(existsSync(mine)).toBe(false)
      expect(existsSync(theirs)).toBe(true)
      expect(existsSync(root)).toBe(true) // the root itself is never removed either
    } finally { rmSync(b, { recursive: true, force: true }) }
  })
  it('isInside handles look-alike folders', () => {
    expect(isInside('/a/Cuebind', '/a/Cuebind/x')).toBe(true)
    expect(isInside('/a/Cuebind', '/a/Cuebind2/x')).toBe(false)
    expect(isInside('/a/Cuebind', '/a/Cuebind/../x')).toBe(false)
    expect(isInside('/a/Cuebind', '/a/Cuebind')).toBe(false)
  })
  it('sweeps only leftovers older than 24 hours', async () => {
    const b = base(), root = tempRoot(b)
    try {
      const old = await createTempFile('.srt', 'old', root), fresh = await createTempFile('.srt', 'new', root)
      const oldDir = await createTempDir(root); mkdirSync(join(oldDir, 'sub'))
      const longAgo = new Date(Date.now() - 25 * 3600 * 1000)
      utimesSync(old, longAgo, longAgo); utimesSync(oldDir, longAgo, longAgo)
      expect(await sweepStaleTemp(root)).toBe(2)
      expect(existsSync(old)).toBe(false); expect(existsSync(oldDir)).toBe(false); expect(existsSync(fresh)).toBe(true)
      expect(await sweepStaleTemp(join(b, 'missing'))).toBe(0) // no folder yet: nothing to do
    } finally { rmSync(b, { recursive: true, force: true }) }
  })
})
