import { useEffect, useRef, useState } from 'react'
import type { MediaInfo } from '@shared/types'

/**
 * Preview frames for a list of videos: path -> data URL (null = could not make one). Waits until a file has been probed so the
 * frame can be taken from a sensible point, then asks one file at a time so the list stays responsive. `enabled` = the setting.
 */
export function useThumbnails(paths: string[], media: Record<string, MediaInfo | null>, enabled: boolean): Record<string, string | null> {
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({})
  const requested = useRef(new Set<string>())
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void (async () => {
      for (const p of paths) {
        if (cancelled) return
        const info = media[p]
        if (info === undefined || requested.current.has(p)) continue // not probed yet, or already asked
        requested.current.add(p)
        const url = info === null ? null : await window.cuebind.thumbnail(p, info.durationSec).catch(() => null)
        // Always keep the result, even if the effect restarted meanwhile (each finished probe restarts it): cancelling only stops the loop.
        setThumbs((prev) => ({ ...prev, [p]: url }))
      }
    })()
    return () => { cancelled = true }
  }, [paths, media, enabled])
  return thumbs
}
