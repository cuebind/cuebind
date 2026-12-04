import { useMemo, useState } from 'react'
import { FilePlus2, FolderPlus, Info, Play, Trash2, TriangleAlert, Layers } from 'lucide-react'
import { dirOf } from '@shared/matcher'
import { planTracks, summarizeTracks, type LangCount } from '@shared/tracks'
import type { MergeResult } from '@shared/types'
import { DropZone } from '../components/DropZone'
import { EmptyState } from '../components/EmptyState'
import { FileTable } from '../components/FileTable'
import { OutputFolderPicker } from '../components/OutputFolderPicker'
import { useMediaInfo } from '../useMediaInfo'
import { useSettings } from '../useSettings'
import { useThumbnails } from '../useThumbnails'
import { noFilesMessage } from '@shared/inputFormats'

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
const FAILED: MergeResult = { queued: 0, warnings: [], errors: ['Something went wrong while adding these jobs. Please try again.'] }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function LangChecks({ title, kind, items, unticked, onToggle }: { title: string; kind: 'audio' | 'subtitles'; items: LangCount[]; unticked: Set<string>; onToggle: (code: string) => void }) {
  return (
    <fieldset className="langset">
      <legend><strong>{title}</strong> <span className="muted small">tick what to keep</span></legend>
      {items.length === 0 && <span className="muted small">None found in these files.</span>}
      {items.map((l) => (
        <label key={l.code} className="subline">
          <input type="checkbox" checked={!unticked.has(l.code)} onChange={() => onToggle(l.code)} />
          <span>{l.label} {kind} - {plural(l.files, 'file', 'files')}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** Edit > Tracks: remove audio and subtitle languages from many files at once. Nothing is re-encoded. */
export function TracksSection({ onQueued }: { onQueued: () => void }) {
  const { settings, update } = useSettings()
  const outputDir = settings.defaultOutputDir
  const [files, setFiles] = useState<string[]>([])
  const [unAudio, setUnAudio] = useState<Set<string>>(new Set()) // languages the person unticked; anything new defaults to kept
  const [unSubs, setUnSubs] = useState<Set<string>>(new Set())
  const [prefAudio, setPrefAudio] = useState('') // '' = leave as is
  const [prefSub, setPrefSub] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<MergeResult | null>(null)

  const media = useMediaInfo(files)
  const thumbs = useThumbnails(files, media, settings.showThumbnails)
  const summary = useMemo(() => summarizeTracks(files.map((f) => media[f])), [files, media])
  const keepAudio = summary.audio.map((l) => l.code).filter((c) => !unAudio.has(c))
  const keepSubs = summary.subs.map((l) => l.code).filter((c) => !unSubs.has(c))
  // A preference for a language that is no longer ticked would do nothing, so it is treated as "leave as is".
  const effPrefAudio = keepAudio.includes(prefAudio) ? prefAudio : null
  const effPrefSub = prefSub === 'none' || keepSubs.includes(prefSub) ? prefSub : null

  const rows = useMemo(() => files.map((path) => {
    const info = media[path]
    const plan = info?.streams ? planTracks(info, { keepAudio, keepSubs, preferredAudio: effPrefAudio, preferredSub: effPrefSub }) : null
    return { path, info, plan }
  }), [files, media, keepAudio.join('|'), keepSubs.join('|'), effPrefAudio, effPrefSub]) // eslint-disable-line react-hooks/exhaustive-deps
  const toRun = rows.filter((r) => r.plan && !r.plan.skip)
  const sameFolder = files.some((v) => outputDir && dirOf(v).toLowerCase() === outputDir.replace(/[\\/]+$/, '').toLowerCase())
  const canStart = toRun.length > 0 && !!outputDir && !sameFolder && !busy
  // Why Start is greyed out, in plain words (the "same folder" case already has its own message below).
  const startHint = files.length === 0 ? 'Add some videos first.'
    : toRun.length === 0 ? (rows.some((r) => r.info === undefined) ? 'Still reading your files…' : 'Nothing to change yet. Untick a language you want to remove from the files.')
    : !outputDir ? 'Choose an output folder first.'
    : null

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void) => (code: string) => { const n = new Set(set); if (n.has(code)) n.delete(code); else n.add(code); setter(n) }
  const addPaths = async (paths: string[]) => {
    if (!paths.length) return
    try {
      const r = await window.cuebind.files.scan(paths)
      setFiles((f) => [...new Set([...f, ...r.videos])].sort(natural))
      setNotice(r.videos.length === 0 ? { queued: 0, warnings: [noFilesMessage()], errors: [] } : null)
    } catch { setNotice({ queued: 0, warnings: [], errors: ['Cuebind could not read those files or folders.'] }) }
  }
  const clearAll = () => { setFiles([]); setUnAudio(new Set()); setUnSubs(new Set()); setPrefAudio(''); setPrefSub(''); setNotice(null) }

  const start = async () => {
    setBusy(true); setNotice(null)
    try {
      const res = await window.cuebind.tracks.enqueue({ outputDir, inputs: files, keepAudio, keepSubs, preferredAudio: effPrefAudio, preferredSub: effPrefSub })
      if (res.queued > 0 && res.errors.length === 0 && res.warnings.length === 0) onQueued()
      else { setNotice(res); if (res.queued > 0) clearAll() }
    } catch { setNotice(FAILED) }
    finally { setBusy(false) }
  }

  const noticeBlock = notice && (
    <div className="notice">
      {notice.queued > 0 && <p>{plural(notice.queued, 'job', 'jobs')} added to the queue.</p>}
      {notice.errors.map((m) => <p key={m} className="bad small">{m}</p>)}
      {notice.warnings.map((m) => <p key={m} className="warn-text small">{m}</p>)}
      {notice.queued > 0 && <button className="btn" onClick={onQueued}>Go to queue</button>}
    </div>
  )

  return (
    <DropZone onPaths={addPaths}>
      <div className="section">
        <div className="row">
          <p className="muted">Remove audio and subtitle languages you do not need from many videos at once. Nothing is re-encoded, so it is fast and the picture is untouched.</p>
          <div className="actions">
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('media'))}><FilePlus2 size={16} /> Add files</button>
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('folder'))}><FolderPlus size={16} /> Add folder</button>
            {files.length > 0 && <button className="btn ghost" onClick={clearAll}><Trash2 size={16} /> Clear</button>}
          </div>
        </div>

        {files.length === 0 ? (
          <>
            <EmptyState icon={<Layers size={36} />} title="Drop videos here to choose which tracks to keep"
              hint="Cuebind lists the audio and subtitle languages it finds, and you tick the ones to keep." />
            {noticeBlock}
          </>
        ) : (
          <>
            <FileTable rows={rows.map((r) => ({
              path: r.path, info: r.info,
              note: r.plan && (
                <>
                  <div className="small">{r.plan.skip ? <span className="muted">{r.plan.skip} It will be skipped.</span>
                    : <span>Keeps {r.plan.audio.length} of {r.plan.audio.length + r.plan.removedAudio} audio, {r.plan.subs.length} of {r.plan.subs.length + r.plan.removedSubs} subtitles</span>}</div>
                  {r.plan.warnings.map((w) => <div key={w} className="warn-text small"><TriangleAlert size={13} /> {w}</div>)}
                </>
              )
            }))} thumbs={settings.showThumbnails ? thumbs : undefined} onRemove={(p) => setFiles((f) => f.filter((x) => x !== p))} />

            <div className="panel">
              <div className="langgrid">
                <LangChecks title="Audio" kind="audio" items={summary.audio} unticked={unAudio} onToggle={toggle(unAudio, setUnAudio)} />
                <LangChecks title="Subtitles" kind="subtitles" items={summary.subs} unticked={unSubs} onToggle={toggle(unSubs, setUnSubs)} />
              </div>
              <div className="row">
                <label className="fixfield"><span className="muted small">Preferred default audio</span>
                  <select value={effPrefAudio ?? ''} onChange={(e) => setPrefAudio(e.target.value)} aria-label="Preferred default audio">
                    <option value="">Leave as it is</option>
                    {summary.audio.filter((l) => keepAudio.includes(l.code)).map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                  </select></label>
                <label className="fixfield"><span className="muted small">Preferred default subtitle</span>
                  <select value={effPrefSub ?? ''} onChange={(e) => setPrefSub(e.target.value)} aria-label="Preferred default subtitle">
                    <option value="">Leave as it is</option>
                    <option value="none">No subtitle on by default</option>
                    {summary.subs.filter((l) => keepSubs.includes(l.code)).map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                  </select></label>
              </div>
              <p className="muted small">Video, chapters and fonts are always kept. A video never ends up without sound: if none of the languages you keep are in a file, its original main audio stays. The default track is the first kept track of the preferred language.</p>
              <OutputFolderPicker value={outputDir} onChange={(d) => void update({ defaultOutputDir: d })} />
              {sameFolder && <p className="bad small">Choose a folder different from your originals. Cuebind never changes your original files.</p>}
              {noticeBlock}
              {startHint && <p className="warn-text small"><Info size={14} /> {startHint}</p>}
              <div className="row">
                <span className="muted small">{toRun.length} of {files.length} file(s) will be changed{files.length - toRun.length > 0 ? `; ${files.length - toRun.length} will be skipped` : ''}</span>
                <button className="btn primary" disabled={!canStart} onClick={start}><Play size={16} /> Start</button>
              </div>
            </div>
          </>
        )}
      </div>
    </DropZone>
  )
}
