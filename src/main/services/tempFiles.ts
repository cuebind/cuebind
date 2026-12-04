// Temp files Cuebind makes itself (prepared subtitles, preview samples). Everything lives in <OS temp>/Cuebind so that
// (a) the queue can prove a path is ours before deleting it, and (b) leftovers from a crash can be swept at start-up.
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve, isAbsolute } from 'node:path'

export const TEMP_FOLDER_NAME = 'Cuebind'
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000

/** <OS temp>/Cuebind. `base` is injectable for tests. */
export const tempRoot = (base: string = tmpdir()): string => join(base, TEMP_FOLDER_NAME)

/** True only for paths strictly inside `root`. The guard that stops a bug from ever deleting a user's file. */
export function isInside(root: string, p: string): boolean {
  const rel = relative(resolve(root), resolve(p))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** A unique path inside the temp folder (the folder is created, the file is not). `ext` like ".srt". */
export async function tempPath(ext = '', root: string = tempRoot()): Promise<string> {
  await mkdir(root, { recursive: true })
  return join(root, `${randomUUID()}${ext}`)
}

/** Creates a temp file with the given content and returns its path. */
export async function createTempFile(ext: string, data: string | Uint8Array, root: string = tempRoot()): Promise<string> {
  const p = await tempPath(ext, root)
  await writeFile(p, data)
  return p
}

/** Creates a unique temp folder (for several related files, e.g. preview frames) and returns its path. */
export async function createTempDir(root: string = tempRoot()): Promise<string> {
  const p = await tempPath('', root)
  await mkdir(p, { recursive: true })
  return p
}

/** Deletes the given files/folders, but only those inside `root`. Never throws. */
export async function removeOwned(paths: readonly string[], root: string = tempRoot()): Promise<void> {
  await Promise.all(paths.filter((p) => isInside(root, p)).map((p) => rm(p, { recursive: true, force: true }).catch(() => {})))
}

/** At app start: delete things older than 24 h left behind by a crash or a forced quit. Never throws. */
export async function sweepStaleTemp(root: string = tempRoot(), now = Date.now(), maxAgeMs = STALE_AFTER_MS): Promise<number> {
  let names: string[]
  try { names = await readdir(root) } catch { return 0 }
  let removed = 0
  for (const n of names) {
    const p = join(root, n)
    try {
      const s = await stat(p)
      if (now - s.mtimeMs > maxAgeMs) { await rm(p, { recursive: true, force: true }); removed++ }
    } catch { /* gone already, or locked: try again next start */ }
  }
  return removed
}
