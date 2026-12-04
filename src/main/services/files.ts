import { readdir, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { SUB_EXT, VIDEO_EXT } from '@shared/inputFormats'
import type { ScanResult } from '@shared/types'

// The accepted file types live in ONE place (src/shared/inputFormats.ts); re-exported so older imports keep working.
export { SUB_EXT, VIDEO_EXT }
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

/** Expands dropped/picked files and folders (recursively, not following symlinks) into video and subtitle lists. */
export async function scanPaths(paths: string[]): Promise<ScanResult> {
  const videos = new Set<string>(), subtitles = new Set<string>()
  async function visit(p: string, depth: number): Promise<void> {
    let st
    try { st = await stat(p) } catch { return }
    if (st.isDirectory()) {
      if (depth > 12) return
      let entries
      try { entries = await readdir(p, { withFileTypes: true }) } catch { return }
      for (const e of entries) if (!e.isSymbolicLink()) await visit(join(p, e.name), depth + 1)
    } else {
      const ext = extname(p).slice(1).toLowerCase()
      if (VIDEO_EXT.includes(ext)) videos.add(p)
      else if (SUB_EXT.includes(ext)) subtitles.add(p)
    }
  }
  for (const p of paths) await visit(p, 0)
  return { videos: [...videos].sort(natural), subtitles: [...subtitles].sort(natural) }
}
