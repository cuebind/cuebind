import type { FormatChoice } from '@shared/convertView'
import type { FormatId } from '@shared/formats'

interface Props { choices: FormatChoice[]; value: FormatId; onChange: (id: FormatId) => void }

/** "Convert to": formats in two groups, each with its one-line hint. A format that cannot be used says why right next to it (no tooltips). */
export function FormatPicker({ choices, value, onChange }: Props) {
  const groups = [{ title: 'Common', items: choices.filter((c) => c.group === 'common') }, { title: 'Other', items: choices.filter((c) => c.group === 'other') }]
  return (
    <div className="fmtpicker" role="radiogroup" aria-label="Convert to">
      {groups.map((g) => (
        <fieldset key={g.title} className="fmtgroup">
          <legend className="small muted">{g.title}</legend>
          {g.items.map((c) => (
            <label key={c.id} className={`fmt${value === c.id ? ' active' : ''}${c.disabled ? ' disabled' : ''}`}>
              <input type="radio" name="convert-to" checked={value === c.id} disabled={c.disabled} onChange={() => onChange(c.id)} />
              <span className="fmtname">{c.label}</span>
              <span className="small muted">{c.hint}</span>
              {c.reason && <span className="small warn-text fmtreason">{c.reason}</span>}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  )
}
