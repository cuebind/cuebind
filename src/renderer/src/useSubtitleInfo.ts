import { useEffect, useRef, useState } from 'react'
import type { SubtitleInspect } from '@shared/types'

/** Detects the text encoding of each subtitle file in the background (read in the main process). Null = could not be read. */
export function useSubtitleInfo(paths: string[]): Record<string, SubtitleInspect | null> {
  const [info, setInfo] = useState<Record<string, SubtitleInspect | null>>({})
  const done = useRef(new Set<string>())
  useEffect(() => {
    let cancelled = false
    void (async () => {
      for (const p of paths) {
        if (cancelled) return
        if (done.current.has(p)) continue
        done.current.add(p)
        const r = await window.cuebind.subtitles.inspect(p).catch(() => null)
        setInfo((prev) => ({ ...prev, [p]: r }))
      }
    })()
    return () => { cancelled = true }
  }, [paths])
  return info
}
