import { Minimize2, Repeat } from 'lucide-react'
import type { ConvertPreset } from '@shared/compat'

const PRESETS = [
  { id: 'smaller', title: 'Smaller file (H.265)', hint: 'Shrinks most videos a lot with similar quality. Takes longer.', icon: Minimize2 },
  { id: 'same', title: 'Same quality', hint: 'Changes the format without quality loss. Very fast when no re-encoding is needed.', icon: Repeat }
] as const

export function PresetPicker({ value, onChange }: { value: ConvertPreset; onChange: (p: ConvertPreset) => void }) {
  return (
    <div className="presets" role="radiogroup" aria-label="Goal">
      {PRESETS.map(({ id, title, hint, icon: Icon }) => (
        <button key={id} role="radio" aria-checked={value === id} className={value === id ? 'preset active' : 'preset'} onClick={() => onChange(id)}>
          <Icon size={20} />
          <strong>{title}</strong>
          <span className="muted small">{hint}</span>
        </button>
      ))}
    </div>
  )
}
