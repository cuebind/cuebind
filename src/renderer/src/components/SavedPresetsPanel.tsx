import { Pencil, Trash2 } from 'lucide-react'
import { describePreset } from '@shared/presets'
import { usePresetList } from '../usePresets'
import { InlineNameField } from './InlineNameField'

/** Settings > Saved presets: the same list as the Convert page, with Rename and Delete. New presets are saved from the Convert page. */
export function SavedPresetsPanel() {
  const { presets, mode, setMode, cancel, error, rename, remove } = usePresetList()
  return (
    <section className="panel">
      <div>
        <strong>Saved presets</strong>
        <p className="muted small">Save them on the Convert & Compress page with Save current settings. A preset never holds an output folder or a list of files.</p>
      </div>
      {presets.length === 0 && <p className="muted small">No saved presets yet.</p>}
      {presets.map((p) => (
        <div key={p.id} className="row preset-row">
          {mode.kind === 'rename' && mode.id === p.id ? (
            <InlineNameField initial={p.name} label={`New name for ${p.name}`} submitLabel="Rename" error={error} onSubmit={(n) => rename(p.id, n)} onCancel={cancel} />
          ) : (
            <>
              <span className="preset-row-text"><strong>{p.name}</strong><span className="muted small block-text">{describePreset(p.options)}</span></span>
              {mode.kind === 'delete' && mode.id === p.id ? (
                <span className="name-field" role="alertdialog" aria-label={`Delete ${p.name}?`}>
                  <span>Delete '{p.name}'?</span>
                  <button className="btn" onClick={() => remove(p.id)}>Delete</button>
                  <button className="btn ghost" autoFocus onClick={cancel}>Keep</button>
                </span>
              ) : (
                <span className="actions">
                  <button className="btn ghost" aria-label={`Rename ${p.name}`} onClick={() => setMode({ kind: 'rename', id: p.id })}><Pencil size={14} /> Rename</button>
                  <button className="btn ghost" aria-label={`Delete ${p.name}`} onClick={() => setMode({ kind: 'delete', id: p.id })}><Trash2 size={14} /> Delete</button>
                </span>
              )}
            </>
          )}
        </div>
      ))}
    </section>
  )
}
