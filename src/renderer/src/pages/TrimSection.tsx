import { useMemo, useState } from 'react'
import { FilePlus2, FolderPlus, Info, Play, Scissors, Trash2, TriangleAlert } from 'lucide-react'
import { dirOf } from '@shared/matcher'
import { checkTrim, formatTrimTime, parseTrimTime } from '@shared/trim'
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
const TIME_HINT = 'Use mm:ss or h:mm:ss, for example 1:30.'

/** Edit > Trim: cut the same amount from the start and the end of many videos. */
export function TrimSection({ onQueued }: { onQueued: () => void }) {
  const { settings, update } = useSettings()
  const outputDir = settings.defaultOutputDir
  const [files, setFiles] = useState<string[]>([])
  const [startText, setStartText] = useState('')
  const [endText, setEndText] = useState('')
  const [mode, setMode] = useState<'fast' | 'exact'>('fast')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<MergeResult | null>(null)

  const media = useMediaInfo(files)
  const thumbs = useThumbnails(files, media, settings.showThumbnails)
  const start = parseTrimTime(startText), end = parseTrimTime(endText)
  const valid = start !== null && end !== null
  const nothingToCut = valid && start === 0 && end === 0

  const rows = useMemo(() => files.map((path) => {
    const info = media[path]
    const check = info && valid ? checkTrim(info.durationSec, start!, end!) : null
    return { path, info, check }
  }), [files, media, valid, start, end])
  const toRun = rows.filter((r) => r.check?.ok)
  const sameFolder = files.some((v) => outputDir && dirOf(v).toLowerCase() === outputDir.replace(/[\\/]+$/, '').toLowerCase())
  const canStart = valid && !nothingToCut && toRun.length > 0 && !!outputDir && !sameFolder && !busy
  // Why Start is greyed out, in plain words (the "same folder" and "nothing to cut" cases already have their own messages).
  const startHint = files.length === 0 ? 'Add some videos first.'
    : !valid ? 'One of the times is not valid. Use minutes:seconds, like 1:30.'
    : nothingToCut ? null
    : rows.some((r) => r.info === undefined) ? 'Still reading your files…'
    : toRun.length === 0 ? 'None of these files can be cut by that much. Try a smaller cut.'
    : !outputDir ? 'Choose an output folder first.'
    : null

  const addPaths = async (paths: string[]) => {
    if (!paths.length) return
    try {
      const r = await window.cuebind.files.scan(paths)
      setFiles((f) => [...new Set([...f, ...r.videos])].sort(natural))
      setNotice(r.videos.length === 0 ? { queued: 0, warnings: [noFilesMessage()], errors: [] } : null)
    } catch { setNotice({ queued: 0, warnings: [], errors: ['Cuebind could not read those files or folders.'] }) }
  }
  const clearAll = () => { setFiles([]); setNotice(null) }

  const run = async () => {
    if (!valid) return
    setBusy(true); setNotice(null)
    try {
      const res = await window.cuebind.trim.enqueue({ outputDir, inputs: files, startSec: start!, endSec: end!, mode })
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
          <p className="muted">Cut the same amount from the start and the end of many videos at once, for example to remove an intro or end credits.</p>
          <div className="actions">
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('media'))}><FilePlus2 size={16} /> Add files</button>
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('folder'))}><FolderPlus size={16} /> Add folder</button>
            {files.length > 0 && <button className="btn ghost" onClick={clearAll}><Trash2 size={16} /> Clear</button>}
          </div>
        </div>

        {files.length === 0 ? (
          <>
            <EmptyState icon={<Scissors size={36} />} title="Drop videos here to trim them" hint="Choose how much to cut from the start and the end, and Cuebind shows each video's new length." />
            {noticeBlock}
          </>
        ) : (
          <>
            <FileTable rows={rows.map((r) => ({
              path: r.path, info: r.info,
              note: r.info && r.check && (r.check.ok
                ? <div className="small">New length: <strong>{formatTrimTime(r.check.newDurationSec)}</strong> <span className="muted">(now {formatTrimTime(r.info.durationSec ?? 0)})</span></div>
                : <div className={r.check.reason === 'too-short' ? 'warn-text small' : 'bad small'}><TriangleAlert size={13} /> {r.check.reason === 'too-short' ? 'Too short for this cut. It will be skipped.' : 'Length unknown. It cannot be trimmed.'}</div>)
            }))} thumbs={settings.showThumbnails ? thumbs : undefined} onRemove={(p) => setFiles((f) => f.filter((x) => x !== p))} />

            <div className="panel">
              <div className="row">
                <label className="fixfield"><span>Cut from the start</span>
                  <input className="num" type="text" inputMode="numeric" placeholder="0:00" value={startText} aria-label="Cut from the start" aria-invalid={start === null}
                    onChange={(e) => setStartText(e.target.value)} />
                  {start === null && <span className="bad small">{TIME_HINT}</span>}</label>
                <label className="fixfield"><span>Cut from the end</span>
                  <input className="num" type="text" inputMode="numeric" placeholder="0:00" value={endText} aria-label="Cut from the end" aria-invalid={end === null}
                    onChange={(e) => setEndText(e.target.value)} />
                  {end === null && <span className="bad small">{TIME_HINT}</span>}</label>
              </div>
              <div role="radiogroup" aria-label="Trim mode" className="langset">
                <label className="subline"><input type="radio" name="trim-mode" checked={mode === 'fast'} onChange={() => setMode('fast')} />
                  <span>Fast (no re-encoding; cuts at the nearest keyframe, so it can be off by a few seconds)</span></label>
                <label className="subline"><input type="radio" name="trim-mode" checked={mode === 'exact'} onChange={() => setMode('exact')} />
                  <span>Exact (re-encodes the video)</span></label>
              </div>
              <p className="muted small">{mode === 'fast'
                ? 'Quick and lossless. The new video may start up to a few seconds earlier than you asked, because it can only begin at a keyframe.'
                : 'Frame-accurate, but takes longer and re-encodes the video at high quality. Audio is not re-encoded.'}</p>
              {nothingToCut && <p className="muted small">Enter how much to cut from the start or the end.</p>}
              <OutputFolderPicker value={outputDir} onChange={(d) => void update({ defaultOutputDir: d })} />
              {sameFolder && <p className="bad small">Choose a folder different from your originals. Cuebind never changes your original files.</p>}
              {noticeBlock}
              {startHint && <p className="warn-text small"><Info size={14} /> {startHint}</p>}
              <div className="row">
                <span className="muted small">{toRun.length} of {files.length} file(s) will be trimmed{valid && !nothingToCut && files.length - toRun.length > 0 ? `; ${files.length - toRun.length} will be skipped` : ''}</span>
                <button className="btn primary" disabled={!canStart} onClick={run}><Play size={16} /> Start</button>
              </div>
            </div>
          </>
        )}
      </div>
    </DropZone>
  )
}
