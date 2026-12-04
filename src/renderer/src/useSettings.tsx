import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Settings } from '@shared/types'

interface Ctx { settings: Settings; update: (patch: Partial<Settings>) => Promise<void> }
const SettingsContext = createContext<Ctx | null>(null)

/** Loads settings once, then keeps one shared copy so every page sees changes immediately. Renders nothing until loaded (a few ms). */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings | null>(null)
  useEffect(() => { void window.cuebind.settings.get().then(setSettings) }, [])

  const update = useCallback(async (patch: Partial<Settings>) => {
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev)) // optimistic, so toggles feel instant
    try { setSettings(await window.cuebind.settings.update(patch)) }
    catch { setSettings(await window.cuebind.settings.get()) } // fall back to what is really saved
  }, [])

  if (!settings) return null
  return <SettingsContext.Provider value={{ settings, update }}>{children}</SettingsContext.Provider>
}

export function useSettings(): Ctx {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error('useSettings must be used inside <SettingsProvider>')
  return ctx
}
