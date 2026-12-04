import { useMemo, useState } from 'react'
import { FilePlus2, FolderPlus, Info, Music, Play, Trash2, TriangleAlert } from 'lucide-react'
import { effectiveTrackChoice, kbpsFor, planAudioExtract, summarizeAudioPlans } from '@shared/audioExtract'
import { AUDIO_TARGETS, AUDIO_TARGET_IDS, audioTargetAvailability, type AudioTargetId } from '@shared/formats'
import { noFilesMessage } from '@shared/inputFormats'
import { dirOf } from '@shared/matcher'
import { summarizeTracks } from '@shared/tracks'
import type { MergeResult } from '@shared/types'
import { DropZone } from '../components/DropZone'
import { EmptyState } from '../components/EmptyState'
import { FileTable } from '../components/FileTable'
import { OutputFolderPicker } from '../components/OutputFolderPicker'
import { useBuildCapabilities } from '../useBuildCapabilities'
import { useMediaInfo } from '../useMediaInfo'
import { useSettings } from '../useSettings'
import { useThumbnails } from '../useThumbnails'

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
const FAILED: MergeResult = { queued: 0, warnings: [], errors: ['Something went wrong while adding these jobs. Please try again.'] }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Edit > Audio: save the sound of many videos as separate audio files. One audio track per file, the video is untouched. */
export function AudioSection({ onQueued }: { onQueued: () => void }) {
  const { settings, update } = useSettings()
  const caps = useBuildCapabilities()
  const outputDir = settings.defaultOutputDir
  const [files, setFiles] = useState<string[]>([])
  const [target, setTarget] = useState<AudioTargetId>('mp3')
  const [kbps, setKbps] = useState<number | null>(null) // null = the format's own default
  const [track, setTrack] = useState<string | null>(null) // null = each file's default track
  const [reencode, setReencode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<MergeResult | null>(null)

  // What this installation can really make: the table says what each format needs, the build says what it has.
  const choices = AUDIO_TARGET_IDS.map((id) => (caps ? audioTargetAvailability(id, caps) : { id, ok: true, missing: [] as string[], reason: null }))
  const available = choices.filter((c) => c.ok).map((c) => c.id)
  const effTarget: AudioTargetId = available.includes(target) ? target : (available[0] ?? target)
  const spec = AUDIO_TARGETS[effTarget]
  const effKbps = kbpsFor(effTarget, kbps)
  const effReencode = reencode && !spec.lossless

  const media = useMediaInfo(files)
  const thumbs = useThumbnails(files, media, settings.showThumbnails)
  const languages = useMemo(() => summarizeTracks(files.map((f) => media[f])).audio, [files, media])
  const effTrack = effectiveTrackChoice(track, languages)

  const rows = useMemo(() => files.map((path) => {
    const info = media[path]
    const plan = info?.streams ? planAudioExtract(info, { target: effTarget, kbps: effKbps, track: effTrack, reencode: effReencode }) : null
    return { path, info, plan }
  }), [files, media, effTarget, effKbps, effTrack, effReencode])
  const plans = rows.flatMap((r) => (r.plan ? [r.plan] : []))
  const toRun = plans.filter((p) => !p.skip)
  const copied = toRun.filter((p) => p.action === 'copy').length
  const sameFolder = files.some((v) => outputDir && dirOf(v).toLowerCase() === outputDir.replace(/[\\/]+$/, '').toLowerCase())
  const canStart = toRun.length > 0 && !!outputDir && !sameFolder && !busy && available.includes(effTarget)
  // Why Start is greyed out, in plain words (the "same folder" case already has its own message below).
  const startHint = files.length === 0 ? 'Add some videos first.'
    : available.length === 0 ? 'This installation cannot make any of these audio formats.'
    : !available.includes(effTarget) ? (choices.find((c) => c.id === effTarget)?.reason ?? null)
    : toRun.length === 0 ? (rows.some((r) => r.info === undefined) ? 'Still reading your files…' : 'None of these files have audio to save.')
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
  const clearAll = () => { setFiles([]); setTrack(null); setNotice(null) }
  const pickTarget = (id: AudioTargetId) => { setTarget(id); setKbps(null) } // each format starts at its own usual bit rate

  const start = async () => {
    setBusy(true); setNotice(null)
    try {
      const res = await window.cuebind.audio.enqueue({ outputDir, inputs: files, target: effTarget, kbps: effKbps, track: effTrack, reencode: effReencode })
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
          <p className="muted">Save the sound of many videos as separate audio files, for example to keep a soundtrack or listen to a talk. One audio track is saved per video, and the videos themselves are not changed.</p>
          <div className="actions">
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('media'))}><FilePlus2 size={16} /> Add files</button>
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('folder'))}><FolderPlus size={16} /> Add folder</button>
            {files.length > 0 && <button className="btn ghost" onClick={clearAll}><Trash2 size={16} /> Clear</button>}
          </div>
        </div>

        {files.length === 0 ? (
          <>
            <EmptyState icon={<Music size={36} />} title="Drop videos here to save their sound" hint="Choose MP3, AAC, FLAC or Opus, and Cuebind shows what it will do with each video." />
            {noticeBlock}
          </>
        ) : (
          <>
            <FileTable rows={rows.map((r) => ({
              path: r.path, info: r.info,
              note: r.plan && (
                <>
                  <div className="small">{r.plan.skip ? <span className="muted">{r.plan.skip}. It will be skipped.</span> : <span>{r.plan.summary}</span>}</div>
                  {r.plan.trackText && !r.plan.skip && <div className="muted small">{r.plan.trackText}</div>}
                  {r.plan.warnings.map((w) => <div key={w} className="warn-text small"><TriangleAlert size={13} /> {w}</div>)}
                  {r.plan.notes.map((n) => <div key={n} className="muted small">{n}</div>)}
                </>
              )
            }))} thumbs={settings.showThumbnails ? thumbs : undefined} onRemove={(p) => setFiles((f) => f.filter((x) => x !== p))} />

            <div className="panel">
              <div className="fmtpicker" role="radiogroup" aria-label="Save as">
                <fieldset className="fmtgroup">
                  <legend className="small muted">Save as</legend>
                  {AUDIO_TARGET_IDS.map((id) => {
                    const t = AUDIO_TARGETS[id]
                    const reason = choices.find((c) => c.id === id)?.reason ?? null
                    return (
                      <label key={id} className={`fmt${effTarget === id ? ' active' : ''}${reason ? ' disabled' : ''}`}>
                        <input type="radio" name="audio-format" checked={effTarget === id} disabled={reason !== null} onChange={() => pickTarget(id)} />
                        <span className="fmtname">{t.label}</span>
                        <span className="small muted">{t.extension} · {t.hint}</span>
                        {reason && <span className="small warn-text fmtreason">{reason}</span>}
                      </label>
                    )
                  })}
                </fieldset>
              </div>

              <div className="row">
                {spec.lossless ? (
                  <p className="muted small">{spec.label} has no bit rate to choose: it keeps the sound exactly as it is in the video.</p>
                ) : (
                  <label className="fixfield"><span className="muted small">Bit rate</span>
                    <select value={effKbps ?? spec.defaultKbps} onChange={(e) => setKbps(Number(e.target.value))} aria-label="Bit rate">
                      {spec.kbpsChoices.map((k) => <option key={k} value={k}>{k} kbps{k === spec.defaultKbps ? ' (usual choice)' : ''}</option>)}
                    </select></label>
                )}
              </div>
              {!spec.lossless && <p className="muted small">A higher number sounds a little better and makes a bigger file.</p>}
              {!spec.lossless && copied > 0 && !effReencode && (
                <p className="muted small"><Info size={13} /> {plural(copied, 'file already has', 'files already have')} {spec.label} audio and will be copied as it is, so the bit rate does not apply to {copied === 1 ? 'it' : 'them'}. Tick Re-encode anyway to convert {copied === 1 ? 'it' : 'them'} again.</p>
              )}

              {languages.length > 1 && (
                <fieldset className="langset" role="radiogroup" aria-label="Which track">
                  <legend><strong>Which track</strong> <span className="muted small">one track is saved per video</span></legend>
                  <label className="subline"><input type="radio" name="audio-track" checked={effTrack === null} onChange={() => setTrack(null)} />
                    <span>Default track <span className="muted small">(the one the video plays first)</span></span></label>
                  {languages.map((l) => (
                    <label key={l.code} className="subline"><input type="radio" name="audio-track" checked={effTrack === l.code} onChange={() => setTrack(l.code)} />
                      <span>{l.label} audio - {plural(l.files, 'file', 'files')}</span></label>
                  ))}
                  <span className="muted small">A video without that language uses its default track, and says so.</span>
                </fieldset>
              )}

              {!spec.lossless && (
                <>
                  <label className="subline"><input type="checkbox" checked={reencode} onChange={(e) => setReencode(e.target.checked)} /><span>Re-encode anyway</span></label>
                  <p className="muted small">Audio that is already {spec.label} is copied as it is: fast, and with no quality loss. Tick this to convert it again, for example to get a different bit rate.</p>
                </>
              )}

              <OutputFolderPicker value={outputDir} onChange={(d) => void update({ defaultOutputDir: d })} />
              {sameFolder && <p className="bad small">Choose a folder different from your originals. Cuebind never changes your original files.</p>}
              {noticeBlock}
              {startHint && <p className="warn-text small"><Info size={14} /> {startHint}</p>}
              <div className="row">
                <span className="muted small">{summarizeAudioPlans(plans)}</span>
                <button className="btn primary" disabled={!canStart} onClick={start}><Play size={16} /> Start</button>
              </div>
            </div>
          </>
        )}
      </div>
    </DropZone>
  )
}
