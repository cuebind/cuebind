import { useEffect, useRef, useState } from 'react'
import { containerLabel } from '@shared/inputFormats'
import type { MediaInfo } from '@shared/types'
import { formatBytes, formatDuration } from './format'

/** Probes files one at a time in the background; value is null if a file could not be read. */
export function useMediaInfo(paths: string[]): Record<string, MediaInfo | null> {
  const [info, setInfo] = useState<Record<string, MediaInfo | null>>({})
  const done = useRef(new Set<string>())
  useEffect(() => {
    let cancelled = false
    void (async () => {
      for (const p of paths) {
        if (cancelled) return
        if (done.current.has(p)) continue
        done.current.add(p)
        const r = await window.cuebind.probe(p)
        if (!cancelled || r.ok) setInfo((prev) => ({ ...prev, [p]: r.ok ? r.info : null }))
      }
    })()
    return () => { cancelled = true }
  }, [paths])
  return info
}

/** One-line summary, e.g. "MKV · 24:10 · 1.2 GB · hevc 1920×1080 · 2 audio · 1 subtitle". */
export function summarize(i: MediaInfo): string {
  const parts = [containerLabel(i.container, i.path), formatDuration(i.durationSec), formatBytes(i.sizeBytes)]
  if (i.video) parts.push(`${i.video.codec}${i.video.width ? ` ${i.video.width}×${i.video.height}` : ''}`)
  parts.push(`${i.audio.length} audio`, `${i.subtitles.length} subtitle${i.subtitles.length === 1 ? '' : 's'}`)
  return parts.join(' · ')
}
