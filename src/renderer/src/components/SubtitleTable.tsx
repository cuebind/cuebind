import { useState } from 'react'
import { Wrench, X } from 'lucide-react'
import { LANGUAGES, fileName, dirOf, type BuildResult, type Row } from '@shared/matcher'
import type { MediaInfo, SubtitleFix, SubtitleInspect } from '@shared/types'
import { summarize } from '../useMediaInfo'
import { SubtitleFixPanel, DEFAULT_FIX, isDefaultFix } from './SubtitleFixPanel'
import { Thumb } from './Thumb'

interface Props {
  result: BuildResult
  allSubs: string[]
  media: Record<string, MediaInfo | null>
  /** path -> preview. Omit to hide thumbnails entirely (setting turned off). */
  thumbs?: Record<string, string | null>
  onAssign: (sub: string, video: string | null) => void
  onLanguage: (sub: string, code: string) => void
  onDefault: (video: string, sub: string) => void
  onBrowse: (video: string) => void
  onRemoveVideo: (video: string) => void
  /** Encoding / timing fix per subtitle path (absent = nothing to fix). */
  fixes: Record<string, SubtitleFix>
  inspect: Record<string, SubtitleInspect | null>
  onFix: (sub: string, fix: SubtitleFix) => void
  /** Timing edits are copied to every subtitle when on. */
  applyTimingToAll: boolean
  onApplyTimingToAll: (on: boolean, current: SubtitleFix) => void
}

const CONF_LABEL = { exact: 'Exact match', episode: 'Episode match', low: 'Low confidence', manual: 'Chosen by you' } as const

function LanguageSelect({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Subtitle language">
      <option value="und">Unknown</option>
      {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </select>
  )
}

function status(row: Row): { label: string; cls: string } {
  if (row.subs.length === 0) return { label: 'No subtitle', cls: 'bad' }
  if (row.subs.some((s) => s.confidence === 'low')) return { label: 'Check match', cls: 'warn' }
  return { label: 'Ready', cls: 'ok' }
}

export function SubtitleTable(p: Props) {
  const { rows, unmatchedSubs, assignment } = p.result
  const [fixOpen, setFixOpen] = useState<string | null>(null) // subtitle path whose Fix panel is open
  /** True when the text of this subtitle will be converted to UTF-8 for the job (detected or chosen). */
  const converts = (path: string): boolean => {
    const enc = p.fixes[path]?.encoding ?? 'auto'
    return enc === 'auto' ? p.inspect[path]?.needsConversion === true : enc !== 'utf-8'
  }
  const pickSub = (video: string, value: string) => {
    if (value === '__browse') p.onBrowse(video)
    else if (value) p.onAssign(value, video)
  }
  return (
    <>
      <div className="table">
        {rows.map((row) => {
          const st = status(row)
          const info = p.media[row.video]
          return (
            <div key={row.video} className={row.subs.length === 0 ? 'trow unmatched' : 'trow'}>
              <div className="tvideo vrow">
                {p.thumbs && <Thumb src={info === null ? null : p.thumbs[row.video]} />}
                <div className="vtext">
                  <div className="fname" title={row.video}>{fileName(row.video)}</div>
                  <div className="muted small">{info ? summarize(info) : info === null ? 'Could not read this file' : 'Reading…'}</div>
                </div>
              </div>
              <div className="tsubs">
                {row.subs.map((s) => (
                  <div key={s.path} className="subline">
                    <input type="radio" name={`def-${row.video}`} checked={row.defaultSub === s.path}
                      onChange={() => p.onDefault(row.video, s.path)} title="Play this track by default" aria-label="Default track" />
                    <span className="fname" title={s.path}>{fileName(s.path)}</span>
                    <LanguageSelect value={s.language} onChange={(c) => p.onLanguage(s.path, c)} />
                    <span className={`badge conf-${s.confidence}`}>{CONF_LABEL[s.confidence]}</span>
                    {converts(s.path) && <span className="badge" title="The text of this subtitle is converted to UTF-8 so every character shows correctly. Your file is not changed.">Converted to UTF-8</span>}
                    {!isDefaultFix(p.fixes[s.path]) && !converts(s.path) && <span className="badge" title="A timing change will be applied to a copy. Your file is not changed.">Timing changed</span>}
                    <button className={fixOpen === s.path ? 'btn ghost active-fix' : 'btn ghost'} aria-expanded={fixOpen === s.path}
                      onClick={() => setFixOpen(fixOpen === s.path ? null : s.path)}><Wrench size={13} /> Fix…</button>
                    <button className="icon-btn" onClick={() => p.onAssign(s.path, null)} aria-label="Remove subtitle"><X size={14} /></button>
                  </div>
                ))}
                <select className="add-sub" value="" onChange={(e) => pickSub(row.video, e.target.value)} aria-label="Add subtitle">
                  <option value="">{row.subs.length ? '+ Add another subtitle' : '+ Choose a subtitle'}</option>
                  {p.allSubs.filter((s) => assignment[s] !== row.video).map((s) => (
                    <option key={s} value={s}>{fileName(s)}{assignment[s] ? ` (now on ${fileName(assignment[s]!)})` : ''}</option>
                  ))}
                  <option value="__browse">Browse for a file…</option>
                </select>
              </div>
              <div className="tstatus">
                <span className={`status ${st.cls}`}>{st.label}</span>
                <button className="icon-btn" onClick={() => p.onRemoveVideo(row.video)} aria-label="Remove video"><X size={14} /></button>
              </div>
              {row.subs.some((s) => s.path === fixOpen) && fixOpen && (
                <SubtitleFixPanel path={fixOpen} fix={p.fixes[fixOpen] ?? DEFAULT_FIX} inspect={p.inspect[fixOpen]}
                  applyAll={p.applyTimingToAll} onApplyAll={(on) => p.onApplyTimingToAll(on, p.fixes[fixOpen] ?? DEFAULT_FIX)}
                  onChange={(f) => p.onFix(fixOpen, f)} onClose={() => setFixOpen(null)} />
              )}
            </div>
          )
        })}
      </div>

      {unmatchedSubs.length > 0 && (
        <div className="panel unmatched-panel">
          <strong>Subtitles without a video ({unmatchedSubs.length})</strong>
          <p className="muted small">Assign each one to a video, or leave them out.</p>
          {unmatchedSubs.map((s) => (
            <div key={s} className="subline">
              <span className="fname" title={dirOf(s)}>{fileName(s)}</span>
              <select value="" onChange={(e) => e.target.value && p.onAssign(s, e.target.value)} aria-label="Assign to video">
                <option value="">Assign to video…</option>
                {rows.map((r) => <option key={r.video} value={r.video}>{fileName(r.video)}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
