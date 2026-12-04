import { useEffect, useState } from 'react'
import { LEGACY_ENCODINGS } from '@shared/subtitleEncoding'
import { SPEED_PRESETS, isNoTiming } from '@shared/subtitleTiming'
import type { SubtitleFix, SubtitleInspect, SubtitlePreview } from '@shared/types'

export const DEFAULT_FIX: SubtitleFix = { encoding: 'auto', offsetMs: 0, speedFactor: 1 }
export const isDefaultFix = (f: SubtitleFix | undefined): boolean => !f || (f.encoding === 'auto' && isNoTiming(f))

const close = (a: number, b: number) => Math.abs(a - b) < 1e-9
const presetFor = (factor: number): string => (close(factor, 1) ? 'none' : SPEED_PRESETS.find((p) => close(p.factor, factor))?.id ?? 'custom')

interface Props {
  path: string
  fix: SubtitleFix
  inspect: SubtitleInspect | null | undefined
  /** true: timing edits here are copied to every subtitle in the list */
  applyAll: boolean
  onApplyAll: (on: boolean) => void
  onChange: (fix: SubtitleFix) => void
  onClose: () => void
}

/** Inline (not a modal) panel under a subtitle: encoding, timing, and a live preview of the first cues. */
export function SubtitleFixPanel({ path, fix, inspect, applyAll, onApplyAll, onChange, onClose }: Props) {
  const [preview, setPreview] = useState<SubtitlePreview | null | undefined>(undefined) // undefined = reading
  const [custom, setCustom] = useState(presetFor(fix.speedFactor) === 'custom')
  const [customText, setCustomText] = useState(String(fix.speedFactor))
  const [offsetText, setOffsetText] = useState(String(fix.offsetMs / 1000))

  // Live preview: re-read after a short pause so typing does not flood the main process.
  useEffect(() => {
    let stale = false
    const t = setTimeout(() => { void window.cuebind.subtitles.preview(path, fix).then((p) => { if (!stale) setPreview(p) }).catch(() => { if (!stale) setPreview(null) }) }, 150)
    return () => { stale = true; clearTimeout(t) }
  }, [path, fix])

  const setOffsetMs = (ms: number) => { const v = Math.round(ms); setOffsetText(String(v / 1000)); onChange({ ...fix, offsetMs: v }) }
  const speedSelect = custom ? 'custom' : presetFor(fix.speedFactor)

  return (
    <div className="fixpanel" role="group" aria-label="Fix subtitle">
      <div className="fixgrid">
        <label className="fixfield">
          <span className="muted small">Text encoding</span>
          <select value={fix.encoding} onChange={(e) => onChange({ ...fix, encoding: e.target.value })} aria-label="Text encoding">
            <option value="auto">{inspect ? `Auto: detected ${inspect.label}` : 'Auto'}</option>
            <option value="utf-8">UTF-8</option>
            {LEGACY_ENCODINGS.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select>
          {inspect && fix.encoding === 'auto' && inspect.confidence !== 'certain' && inspect.confidence !== 'high' && inspect.needsConversion && (
            <span className="warn-text small">Not sure about this one. Check the preview below and pick another if the letters look wrong.</span>
          )}
        </label>

        <div className="fixfield">
          <span className="muted small">Shift all times (seconds)</span>
          <div className="actions">
            <button className="btn" onClick={() => setOffsetMs(fix.offsetMs - 1000)}>−1 s</button>
            <input className="num" type="number" step={0.1} value={offsetText} aria-label="Offset in seconds"
              onChange={(e) => {
                setOffsetText(e.target.value)
                const v = parseFloat(e.target.value)
                if (Number.isFinite(v)) onChange({ ...fix, offsetMs: Math.round(v * 1000) })
              }}
              onBlur={() => setOffsetText(String(fix.offsetMs / 1000))} />
            <button className="btn" onClick={() => setOffsetMs(fix.offsetMs + 1000)}>+1 s</button>
          </div>
          <span className="muted small">Positive = later, negative = earlier.</span>
        </div>

        <div className="fixfield">
          <span className="muted small">Speed (frame rate mismatch)</span>
          <div className="actions">
            <select value={speedSelect} aria-label="Speed"
              onChange={(e) => {
                const v = e.target.value
                if (v === 'custom') { setCustom(true); return }
                setCustom(false)
                const f = v === 'none' ? 1 : SPEED_PRESETS.find((p) => p.id === v)!.factor
                setCustomText(String(f)); onChange({ ...fix, speedFactor: f })
              }}>
              <option value="none">No change</option>
              {SPEED_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              <option value="custom">Custom factor…</option>
            </select>
            {custom && (
              <input className="num" type="number" step={0.001} min={0.5} max={2} value={customText} aria-label="Custom speed factor"
                onChange={(e) => {
                  setCustomText(e.target.value)
                  const v = parseFloat(e.target.value)
                  if (Number.isFinite(v) && v >= 0.5 && v <= 2) onChange({ ...fix, speedFactor: v })
                }} />
            )}
          </div>
          {custom && (parseFloat(customText) < 0.5 || parseFloat(customText) > 2 || !Number.isFinite(parseFloat(customText))) &&
            <span className="bad small">Use a factor between 0.5 and 2.</span>}
        </div>
      </div>

      <div className="fixpreview" aria-live="polite">
        <strong className="small">Preview of the first lines</strong>
        {preview === undefined && <span className="muted small">Reading…</span>}
        {preview === null && <span className="bad small">Cuebind could not read this subtitle file.</span>}
        {preview && preview.cues.length === 0 && <span className="muted small">No lines found to preview in this file.</span>}
        {preview && preview.cues.length > 0 && (
          <div className="previewtable" role="table" aria-label="Old and new subtitle lines">
            <div className="prow phead" role="row"><span role="columnheader">Now</span><span role="columnheader">Text now</span><span role="columnheader">After</span><span role="columnheader">Text after</span></div>
            {preview.cues.map((c, i) => (
              <div key={i} className="prow" role="row">
                <span className="mono" role="cell">{c.oldStart}</span>
                <span role="cell">{c.oldText}</span>
                <span className="mono" role="cell">{c.removed ? 'removed' : c.newStart}</span>
                <span role="cell">{c.newText}</span>
              </div>
            ))}
          </div>
        )}
        {preview && !preview.timingSupported && <span className="muted small">Timing changes are not available for this file type.</span>}
        {preview && preview.dropped > 0 && <span className="warn-text small">{preview.dropped} line(s) would end before the start of the video and will be removed.</span>}
      </div>

      <div className="row">
        <label className="subline">
          <input type="checkbox" checked={applyAll} onChange={(e) => onApplyAll(e.target.checked)} />
          <span>Apply timing to all subtitles in this batch</span>
        </label>
        <div className="actions">
          <button className="btn ghost" disabled={isDefaultFix(fix)} onClick={() => { setCustom(false); setCustomText('1'); setOffsetText('0'); onChange(DEFAULT_FIX) }}>Reset</button>
          <button className="btn" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  )
}
