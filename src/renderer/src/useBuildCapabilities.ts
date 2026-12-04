import { useEffect, useMemo, useState } from 'react'
import type { BuildCapabilities } from '@shared/formats'

/** What this installation can create, read once. Undefined while loading or when it could not be read (then no format is blocked up front). */
export function useBuildCapabilities(): BuildCapabilities | undefined {
  const [raw, setRaw] = useState<{ encoders: string[]; muxers: string[] } | null>(null)
  useEffect(() => { void window.cuebind.formats.capabilities().then(setRaw).catch(() => setRaw(null)) }, [])
  return useMemo(() => (raw ? { encoders: new Set(raw.encoders), muxers: new Set(raw.muxers) } : undefined), [raw])
}
