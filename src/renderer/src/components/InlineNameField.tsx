import { useState } from 'react'
import { MAX_PRESET_NAME } from '@shared/presets'

/** A name field that sits in the page (no pop-up). Enter saves, Esc cancels. */
export function InlineNameField({ initial = '', label, submitLabel, error, onSubmit, onCancel }: {
  initial?: string; label: string; submitLabel: string; error: string | null; onSubmit: (name: string) => void; onCancel: () => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <div className="name-field">
      <input type="text" className="name-input" value={value} maxLength={MAX_PRESET_NAME} autoFocus aria-label={label} aria-invalid={error !== null}
        onFocus={(e) => e.currentTarget.select()} onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSubmit(value) } else if (e.key === 'Escape') { e.preventDefault(); onCancel() } }} />
      <button className="btn" onClick={() => onSubmit(value)}>{submitLabel}</button>
      <button className="btn ghost" onClick={onCancel}>Cancel</button>
      {error && <span className="warn-text small" role="alert">{error}</span>}
    </div>
  )
}
