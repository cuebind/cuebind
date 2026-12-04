import { useState } from 'react'
import type { ConvertOptions, SavedPreset } from '@shared/types'
import { deletePreset, renamePreset, savePreset } from '@shared/presets'
import { useSettings } from './useSettings'

/** What the preset list is asking the person right now. Only one thing at a time. */
export type PresetMode =
  | { kind: 'idle' }
  | { kind: 'save' }
  | { kind: 'replace'; name: string }
  | { kind: 'rename'; id: string }
  | { kind: 'delete'; id: string }

/** The saved presets plus the small conversations around them (name field, replace question, delete question). The decisions are in shared/presets.ts. */
export function usePresetList() {
  const { settings, update } = useSettings()
  const presets: SavedPreset[] = settings.convertPresets
  const [mode, setModeState] = useState<PresetMode>({ kind: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const setMode = (m: PresetMode) => { setModeState(m); setError(null) }
  const cancel = () => setMode({ kind: 'idle' })

  /** Saves `options` under `name`. Returns the saved preset's id, or null when it did not save (a message or the replace question is then shown). */
  const save = (name: string, options: ConvertOptions, replace = false): string | null => {
    const seed = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const r = savePreset(presets, name, options, { replace, seed })
    if (r.ok) { void update({ convertPresets: r.list }); setMode({ kind: 'idle' }); return r.id }
    if (r.reason === 'exists') { setModeState({ kind: 'replace', name: r.existing.name }); setError(null) } else setError(r.message)
    return null
  }
  const rename = (id: string, name: string) => {
    const r = renamePreset(presets, id, name)
    if (r.ok) { void update({ convertPresets: r.list }); setMode({ kind: 'idle' }) }
    else setError('message' in r ? r.message : 'That name cannot be used.')
  }
  const remove = (id: string) => { void update({ convertPresets: deletePreset(presets, id) }); setMode({ kind: 'idle' }) }

  return { presets, mode, setMode, cancel, error, save, rename, remove }
}
