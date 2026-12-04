import { Bookmark, Pencil, Trash2 } from 'lucide-react'
import { describePreset } from '@shared/presets'
import type { ConvertOptions, SavedPreset } from '@shared/types'
import { usePresetList } from '../usePresets'
import { InlineNameField } from './InlineNameField'

/** "Presets" row at the top of the Convert panel: one chip per saved preset (click = apply everything), and Save current settings. */
export function PresetBar({ current, appliedId, changed, notice, onApply, onSaved }: {
  current: ConvertOptions
  /** The last applied preset (still existing), or null. */
  appliedId: string | null
  /** Something differs from that preset now. */
  changed: boolean
  /** One line about the last apply (for example a format that had to change), or null. */
  notice: string | null
  onApply: (p: SavedPreset) => void
  /** A preset was just saved from the current settings, so the page now matches it. */
  onSaved: (id: string) => void
}) {
  const { presets, mode, setMode, cancel, error, save, rename, remove } = usePresetList()
  const asking = mode.kind === 'delete' ? presets.find((p) => p.id === mode.id) : undefined

  return (
    <div className="preset-bar">
      <strong>Presets</strong>
      {presets.length === 0 && mode.kind === 'idle' && <p className="muted small">Presets remember Goal, format, quality, audio and resolution, so you can apply them in one click.</p>}
      {presets.length > 0 && (
        <div className="preset-chips" role="group" aria-label="Saved presets">
          {presets.map((p) => {
            if (mode.kind === 'rename' && mode.id === p.id) {
              return <InlineNameField key={p.id} initial={p.name} label={`New name for ${p.name}`} submitLabel="Rename" error={error} onSubmit={(n) => rename(p.id, n)} onCancel={cancel} />
            }
            if (asking && asking.id === p.id) {
              return (
                <span key={p.id} className="name-field" role="alertdialog" aria-label={`Delete ${p.name}?`}>
                  <span>Delete '{p.name}'?</span>
                  <button className="btn" onClick={() => remove(p.id)}>Delete</button>
                  <button className="btn ghost" autoFocus onClick={cancel}>Keep</button>
                </span>
              )
            }
            const active = appliedId === p.id
            return (
              <span key={p.id} className={active ? 'preset-chip active' : 'preset-chip'}>
                <button className="preset-chip-main" aria-pressed={active} title={describePreset(p.options)} onClick={() => onApply(p)}>
                  {p.name}{active && changed && <span className="muted small"> (changed)</span>}
                </button>
                <button className="preset-chip-icon" aria-label={`Rename ${p.name}`} title="Rename" onClick={() => setMode({ kind: 'rename', id: p.id })}><Pencil size={12} /></button>
                <button className="preset-chip-icon" aria-label={`Delete ${p.name}`} title="Delete" onClick={() => setMode({ kind: 'delete', id: p.id })}><Trash2 size={12} /></button>
              </span>
            )
          })}
        </div>
      )}
      {notice && <p className="muted small" role="status">{notice}</p>}
      {mode.kind === 'save' && <InlineNameField label="Preset name" submitLabel="Save" error={error} onSubmit={(n) => { const id = save(n, current); if (id) onSaved(id) }} onCancel={cancel} />}
      {mode.kind === 'replace' && (
        <div className="name-field" role="alertdialog" aria-label={`Replace ${mode.name}?`}>
          <span>Replace '{mode.name}'?</span>
          <button className="btn" autoFocus onClick={() => { const id = save(mode.name, current, true); if (id) onSaved(id) }}>Replace</button>
          <button className="btn ghost" onClick={() => setMode({ kind: 'save' })}>Back</button>
        </div>
      )}
      {mode.kind === 'idle' && (
        <div><button className="btn ghost" onClick={() => setMode({ kind: 'save' })}><Bookmark size={14} /> Save current settings…</button></div>
      )}
    </div>
  )
}
