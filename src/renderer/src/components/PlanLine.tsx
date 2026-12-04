import { planLine } from '@shared/convertView'
import type { ConversionPlan } from '@shared/planner'
import type { SizeNote } from '@shared/targetSize'

/** What will happen to one file, in plain words: a speed marker, then the plan. Several notes collapse into one expandable line. */
export function PlanLine({ plan, sizeNote }: { plan: ConversionPlan; /** What Target file size means for this file, shown right under its plan. */ sizeNote?: SizeNote | null }) {
  const l = planLine(plan)
  return (
    <div className="planline">
      <div className="small"><strong className={l.kind === 'fast' ? 'ok' : l.kind === 'error' ? 'bad' : undefined}>{l.head}:</strong> {l.text}</div>
      {l.notes.length === 1 && <div className="small warn-text">{l.notes[0]}</div>}
      {sizeNote && <div className={`small ${sizeNote.kind === 'block' ? 'bad' : sizeNote.kind === 'warn' ? 'warn-text' : 'muted'}`}>{sizeNote.text}</div>}
      {l.notes.length > 1 && (
        <details className="notes">
          <summary className="small warn-text">{l.notes.length} notes about this file</summary>
          <ul className="small">{l.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </details>
      )}
    </div>
  )
}
