import { useMemo, useState } from 'react'
import { Captions, FolderPlus, FilePlus2, Info, Play, Trash2, TriangleAlert } from 'lucide-react'
import { buildRows, emptyEdits, dirOf, type Edits } from '@shared/matcher'
import type { MergeResult, SubtitleFix } from '@shared/types'
import { DropZone } from '../components/DropZone'
import { EmptyState } from '../components/EmptyState'
import { OutputFolderPicker } from '../components/OutputFolderPicker'
import { SubtitleTable } from '../components/SubtitleTable'
import { useMediaInfo } from '../useMediaInfo'
import { useThumbnails } from '../useThumbnails'
import { useSettings } from '../useSettings'
import { useSubtitleInfo } from '../useSubtitleInfo'
import { noFilesMessage } from '@shared/inputFormats'

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
const merge = (a: string[], b: string[]) => [...new Set([...a, ...b])].sort(natural)
const hasAss = (subs: string[]) => subs.some((s) => /\.(ass|ssa)$/i.test(s))

const FAILED: MergeResult = { queued: 0, warnings: [], errors: ['Something went wrong while adding these jobs. Please try again.'] }

export function SubtitlesPage({ onQueued }: { onQueued: () => void }) {
  const { settings, update } = useSettings()
  const outputDir = settings.defaultOutputDir // one output folder shared by every page; change it here or in Settings
  const [videos, setVideos] = useState<string[]>([])
  const [subs, setSubs] = useState<string[]>([])
  const [edits, setEdits] = useState<Edits>(emptyEdits)
  const [format, setFormat] = useState<'mkv' | 'mp4'>('mkv')
  const [mode, setMode] = useState<'soft' | 'burn'>('soft')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<MergeResult | null>(null)
  const [fixes, setFixes] = useState<Record<string, SubtitleFix>>({}) // encoding / timing fix per subtitle path
  const [applyTimingToAll, setApplyTimingToAll] = useState(false)

  const media = useMediaInfo(videos)
  const subInfo = useSubtitleInfo(subs)
  const thumbs = useThumbnails(videos, media, settings.showThumbnails)
  const result = useMemo(() => buildRows(videos, subs, edits), [videos, subs, edits])
  const withSubs = result.rows.filter((r) => r.subs.length > 0)
  const skipped = result.rows.length - withSubs.length
  const sameFolder = videos.some((v) => outputDir && dirOf(v).toLowerCase() === outputDir.replace(/[\\/]+$/, '').toLowerCase())
  const burn = mode === 'burn'
  // Burned-in text is rendered by libass, so ASS styling survives even in MP4. The warning only applies to soft tracks.
  const mp4AssWarning = !burn && format === 'mp4' && hasAss(withSubs.flatMap((r) => r.subs.map((s) => s.path)))
  const multiSubVideos = withSubs.filter((r) => r.subs.length > 1).length
  const canStart = withSubs.length > 0 && !!outputDir && !sameFolder && !busy
  // Why Start is greyed out, in plain words (the "same folder" case already has its own message below).
  const startHint = withSubs.length === 0 ? 'No video has a subtitle yet. Add subtitle files, or pick one for a video in the list.'
    : !outputDir ? 'Choose an output folder first.'
    : null

  const setOutputDir = (d: string) => { void update({ defaultOutputDir: d }) }
  const addPaths = async (paths: string[]) => {
    if (!paths.length) return
    try {
      const r = await window.cuebind.files.scan(paths)
      setVideos((v) => merge(v, r.videos)); setSubs((s) => merge(s, r.subtitles))
      setNotice(null)
      if (r.videos.length + r.subtitles.length === 0) setNotice({ queued: 0, warnings: [noFilesMessage(true)], errors: [] })
    } catch { setNotice({ queued: 0, warnings: [], errors: ['Cuebind could not read those files or folders.'] }) }
  }
  /** Saves one subtitle's fix. With "apply timing to all" on, its timing is copied to every other subtitle too (their encodings stay their own). */
  const setFix = (sub: string, fix: SubtitleFix) => setFixes((prev) => {
    const next = { ...prev, [sub]: fix }
    if (applyTimingToAll) for (const s of subs) if (s !== sub) next[s] = { encoding: prev[s]?.encoding ?? 'auto', offsetMs: fix.offsetMs, speedFactor: fix.speedFactor }
    return next
  })
  const toggleApplyAll = (on: boolean, current: SubtitleFix) => {
    setApplyTimingToAll(on)
    if (on && current) setFixes((prev) => { const next = { ...prev }; for (const s of subs) next[s] = { encoding: prev[s]?.encoding ?? 'auto', offsetMs: current.offsetMs, speedFactor: current.speedFactor }; return next })
  }
  const edit = (fn: (e: Edits) => void) => setEdits((prev) => { const n = structuredClone(prev); fn(n); return n })

  const browseFor = async (video: string) => {
    const picked = await window.cuebind.files.pick('subtitle')
    if (!picked.length) return
    const r = await window.cuebind.files.scan(picked)
    setSubs((s) => merge(s, r.subtitles))
    edit((e) => r.subtitles.forEach((p) => { e.assign[p] = video }))
  }

  const start = async () => {
    setBusy(true); setNotice(null)
    try {
      const res = await window.cuebind.subtitles.enqueue({
        mode, format, outputDir,
        items: withSubs.map((r) => ({ video: r.video, subs: r.subs.map((s) => ({ path: s.path, language: s.language, isDefault: s.path === r.defaultSub, fix: fixes[s.path] })) }))
      })
      if (res.queued > 0 && res.errors.length === 0 && res.warnings.length === 0) onQueued()
      else { setNotice(res); if (res.queued > 0) { setVideos([]); setSubs([]); setEdits(emptyEdits()); setFixes({}) } }
    } catch { setNotice(FAILED) }
    finally { setBusy(false) }
  }

  // Shown inside the settings panel once videos exist, or under the empty state when an add found nothing.
  const noticeBlock = notice && (
    <div className="notice">
      {notice.queued > 0 && <p>{notice.queued} job(s) added to the queue.</p>}
      {notice.errors.map((m) => <p key={m} className="bad small">{m}</p>)}
      {notice.warnings.map((m) => <p key={m} className="warn-text small">{m}</p>)}
      {notice.queued > 0 && <button className="btn" onClick={onQueued}>Go to queue</button>}
    </div>
  )

  const clearAll = () => { setVideos([]); setSubs([]); setEdits(emptyEdits()); setNotice(null); setFixes({}); setApplyTimingToAll(false) }

  return (
    <DropZone onPaths={addPaths}>
      <div className="page">
        <div className="row">
          <h1>Subtitles</h1>
          <div className="actions">
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('media'))}><FilePlus2 size={16} /> Add files</button>
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('folder'))}><FolderPlus size={16} /> Add folder</button>
            {videos.length + subs.length > 0 && <button className="btn ghost" onClick={clearAll}><Trash2 size={16} /> Clear</button>}
          </div>
        </div>

        {videos.length === 0 && subs.length === 0 ? (
          <>
            <EmptyState icon={<Captions size={36} />} title="Drop videos and subtitles here to get started"
              hint="Folders work too. Cuebind matches each subtitle to its video by name or episode number." />
            {noticeBlock}
          </>
        ) : (
          <>
            {videos.length === 0 && <p className="muted">Now add the videos these subtitles belong to.</p>}
            {videos.length > 0 && (
              <SubtitleTable result={result} allSubs={subs} media={media} thumbs={settings.showThumbnails ? thumbs : undefined}
                onAssign={(s, v) => edit((e) => { e.assign[s] = v })}
                onLanguage={(s, c) => edit((e) => { e.language[s] = c })}
                onDefault={(v, s) => edit((e) => { e.defaults[v] = s })}
                onBrowse={browseFor}
                onRemoveVideo={(v) => setVideos((all) => all.filter((x) => x !== v))}
                fixes={fixes} inspect={subInfo} onFix={setFix}
                applyTimingToAll={applyTimingToAll}
                onApplyTimingToAll={toggleApplyAll} />
            )}
          </>
        )}

        {videos.length > 0 && (
          <div className="panel">
            <div className="row">
              <strong>Subtitles</strong>
              <div className="segmented" role="radiogroup" aria-label="Subtitle type">
                <button role="radio" aria-checked={!burn} className={!burn ? 'active' : ''} onClick={() => setMode('soft')}>Selectable track</button>
                <button role="radio" aria-checked={burn} className={burn ? 'active' : ''} onClick={() => setMode('burn')}>Burned into picture</button>
              </div>
            </div>
            <div className="row">
              <strong>Save as</strong>
              <div className="segmented" role="radiogroup" aria-label="Output format">
                {(['mkv', 'mp4'] as const).map((f) => (
                  <button key={f} role="radio" aria-checked={format === f} className={format === f ? 'active' : ''} onClick={() => setFormat(f)}>
                    {f.toUpperCase()}{f === 'mkv' && !burn ? ' (recommended)' : ''}
                  </button>
                ))}
              </div>
            </div>
            <p className="muted small">
              {burn ? 'Subtitles are drawn onto the picture, so they show in every player and cannot be turned off. The video is re-encoded (H.264), which takes much longer than adding a track. Audio is not re-encoded.'
                : format === 'mkv' ? 'Subtitles are added as selectable tracks. Video and audio are not re-encoded.'
                : 'Subtitles are converted to MP4 text tracks. Video and audio are not re-encoded.'}
            </p>
            {burn && multiSubVideos > 0 && (
              <p className="warn-text small"><Info size={14} /> {multiSubVideos} video(s) have more than one subtitle. Only the default one (the selected dot) is burned in.</p>
            )}
            {mp4AssWarning && <p className="warn-text"><TriangleAlert size={14} /> Styled ASS/SSA subtitles lose their formatting in MP4. Use MKV to keep it.</p>}
            <OutputFolderPicker value={outputDir} onChange={setOutputDir} />
            {sameFolder && <p className="bad small">Choose a folder different from your originals. Cuebind never changes your original files.</p>}
            {noticeBlock}
            {startHint && <p className="warn-text small"><Info size={14} /> {startHint}</p>}
            <div className="row">
              <span className="muted small">
                {withSubs.length} of {result.rows.length} video(s) ready{skipped > 0 ? `; ${skipped} without a subtitle will be skipped` : ''}
              </span>
              <button className="btn primary" disabled={!canStart} onClick={start}><Play size={16} /> Start</button>
            </div>
          </div>
        )}
      </div>
    </DropZone>
  )
}
