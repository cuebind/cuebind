import { useRef, useState } from 'react'
import {
  DEFAULT_TEMPLATES, TEMPLATE_LABELS, TEMPLATE_NOTES, TEMPLATE_OPS, TOKENS, TOKEN_HELP, renderName, sampleContext, validateTemplate,
  type NameTemplates as Templates, type TemplateOp
} from '@shared/nameTemplate'

/** Settings section: one file-name pattern per operation, with token chips, a live example and validation. */
export function NameTemplatesPanel({ value, onSave }: { value: Templates; onSave: (t: Templates) => void }) {
  const [draft, setDraft] = useState<Templates>(value)
  const inputs = useRef<Partial<Record<TemplateOp, HTMLInputElement | null>>>({})

  const errors = Object.fromEntries(TEMPLATE_OPS.map((op) => [op, validateTemplate(draft[op])])) as Record<TemplateOp, string | null>
  const anyError = TEMPLATE_OPS.some((op) => errors[op] !== null)
  const changed = TEMPLATE_OPS.some((op) => draft[op] !== value[op])

  /** Inserts "{token}" where the cursor is (or replaces the selection), then puts the cursor after it. */
  const insert = (op: TemplateOp, token: string) => {
    const el = inputs.current[op]
    const text = `{${token}}`
    const start = el?.selectionStart ?? draft[op].length, end = el?.selectionEnd ?? start
    setDraft((d) => ({ ...d, [op]: d[op].slice(0, start) + text + d[op].slice(end) }))
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + text.length, start + text.length) })
  }

  const example = (op: TemplateOp): string => {
    if (errors[op]) return ''
    try { return renderName(draft[op], sampleContext(op)) } catch { return '' }
  }

  return (
    <section className="panel">
      <div>
        <strong>File names</strong>
        <p className="muted">How new files are named. Click an item to add it where the cursor is. Characters Windows does not allow are removed, and a file is never overwritten.</p>
      </div>
      {TEMPLATE_OPS.map((op) => {
        const isDefault = draft[op] === DEFAULT_TEMPLATES[op]
        return (
          <div key={op} className="tpl">
            <label className="tpl-label" htmlFor={`tpl-${op}`}><strong>{TEMPLATE_LABELS[op]}</strong>{TEMPLATE_NOTES[op] && <span className="muted small"> {TEMPLATE_NOTES[op]}</span>}</label>
            <div className="row">
              <input id={`tpl-${op}`} ref={(el) => { inputs.current[op] = el }} className="text-input" type="text" spellCheck={false}
                value={draft[op]} onChange={(e) => setDraft((d) => ({ ...d, [op]: e.target.value }))}
                aria-invalid={errors[op] !== null} aria-describedby={`tpl-msg-${op}`} />
              <button className="btn ghost" disabled={isDefault} onClick={() => setDraft((d) => ({ ...d, [op]: DEFAULT_TEMPLATES[op] }))}>Reset to default</button>
            </div>
            <div className="chips" role="group" aria-label={`Items for ${TEMPLATE_LABELS[op]}`}>
              {TOKENS.map((t) => <button key={t} type="button" className="tokenchip" title={TOKEN_HELP[t]} onClick={() => insert(op, t)}>{`{${t}}`}</button>)}
            </div>
            <div id={`tpl-msg-${op}`} className="small">
              {errors[op] ? <span className="bad">{errors[op]}</span> : <span className="muted">Example: <span className="mono">{example(op)}.{sampleContext(op).format ?? 'mkv'}</span></span>}
            </div>
          </div>
        )
      })}
      <div className="actions">
        <button className="btn primary" disabled={anyError || !changed} onClick={() => onSave(draft)}>Save file names</button>
        {changed && <button className="btn ghost" onClick={() => setDraft(value)}>Discard changes</button>}
      </div>
    </section>
  )
}
