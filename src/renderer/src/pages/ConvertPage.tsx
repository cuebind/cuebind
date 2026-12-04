import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, FilePlus2, FileVideo, FolderPlus, Info, Play, Trash2 } from 'lucide-react'
import { AUDIO_CHOICES, AUDIO_KBPS, CRF_RANGE, VIDEO_KBPS, clampKbps, estimateBytes } from '@shared/bitrate'
import type { ConvertPreset } from '@shared/compat'
import { advancedVisibility, convertRows, formatChoices, pickFormat, rowsToRun, runSummary, sizeEstimate, startHint as startHintFor } from '@shared/convertView'
import { FORMATS, type FormatId } from '@shared/formats'
import type { ConversionPlan } from '@shared/planner'
import { MAX_HEIGHT_CHOICES } from '@shared/planner'
import { applyPreset, normalizePresetOptions, sameOptions } from '@shared/presets'
import { TARGET_MB, checkTargetMB, clampTargetMB } from '@shared/targetSize'
import type { AudioMode, ConvertOptions, MaxHeight, MediaInfo, MergeResult, RateMode, SavedPreset, X265Speed } from '@shared/types'
import { DropZone } from '../components/DropZone'
import { EmptyState } from '../components/EmptyState'
import { EstimatePanel } from '../components/EstimatePanel'
import { FileTable } from '../components/FileTable'
import { FormatPicker } from '../components/FormatPicker'
import { PlanLine } from '../components/PlanLine'
import { PresetBar } from '../components/PresetBar'
import { OutputFolderPicker } from '../components/OutputFolderPicker'
import { PresetPicker } from '../components/PresetPicker'
import { PreviewPanel } from '../components/PreviewPanel'
import { formatBytes, formatBytesDecimal } from '../format'
import { useBuildCapabilities } from '../useBuildCapabilities'
import { useMediaInfo } from '../useMediaInfo'
import { useThumbnails } from '../useThumbnails'
import { useSettings } from '../useSettings'
import { noFilesMessage } from '@shared/inputFormats'

const SPEEDS: X265Speed[] = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow']
const DEFAULT_CRF: Record<ConvertPreset, number> = { smaller: 28, same: 18 }
const DEFAULT_AUDIO_KBPS: Record<ConvertPreset, number> = { smaller: 192, same: 192 }
const VIDEO_QUICK_PICKS = [1000, 2500, 5000, 8000]
const SIZE_QUICK_PICKS = [8, 25, 50] // MB: common upload limits and a middle size
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

const FAILED: MergeResult = { queued: 0, warnings: [], errors: ['Something went wrong while adding these jobs. Please try again.'] }

export function ConvertPage({ onQueued }: { onQueued: () => void }) {
  const { settings, update } = useSettings()
  const outputDir = settings.defaultOutputDir // one output folder shared by every page; change it here or in Settings
  const [files, setFiles] = useState<string[]>([])
  const [preset, setPreset] = useState<ConvertPreset>('smaller')
  const [container, setContainer] = useState<FormatId>('mkv')
  const [showAdv, setShowAdv] = useState(false)
  const [rateMode, setRateMode] = useState<RateMode>('crf')
  const [crf, setCrf] = useState(DEFAULT_CRF.smaller)
  const [videoKbps, setVideoKbps] = useState(VIDEO_KBPS.default)
  const [targetMB, setTargetMB] = useState<number>(TARGET_MB.default)
  const [targetMBNote, setTargetMBNote] = useState<string | null>(null) // why the size field was changed when it was left, shown next to it
  const [audioKbps, setAudioKbps] = useState(DEFAULT_AUDIO_KBPS.smaller)
  const [speed, setSpeed] = useState<X265Speed>('medium')
  const [audio, setAudio] = useState<AudioMode>('auto')
  const [keepSubs, setKeepSubs] = useState(true)
  const [maxHeight, setMaxHeight] = useState<MaxHeight>(null)
  const [applied, setApplied] = useState<{ id: string; options: ConvertOptions } | null>(null) // the last saved preset applied, with the format fallback it needed
  const [presetNotice, setPresetNotice] = useState<{ id: string; text: string } | null>(null)
  const [skipEdits, setSkipEdits] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<MergeResult | null>(null)
  const [preview, setPreview] = useState<{ path: string; options: ConvertOptions } | null>(null) // the test encode being shown
  const [previewRunning, setPreviewRunning] = useState(false) // a per-file test encode is encoding right now
  const [trashOriginals, setTrashOriginals] = useState(false) // never saved and not part of a preset: it is off again every time the app starts
  const [estimating, setEstimating] = useState(false) // the batch estimate's sample is encoding right now; only one of the two may run

  const media = useMediaInfo(files)
  const thumbs = useThumbnails(files, media, settings.showThumbnails)
  const caps = useBuildCapabilities() // what this installation can make; undefined until known
  const effective: FormatId = pickFormat(container, preset, caps) // a format the goal cannot use falls back
  const choices = useMemo(() => formatChoices(preset, caps), [preset, caps])

  // One plan per file, from the same planner the real job uses, so the list never promises something the job will not do.
  const rows = useMemo(() => convertRows(files, media, skipEdits, { preset, format: effective, audio, keepSubs, maxHeight, rateMode, targetMB: clampTargetMB(targetMB), audioKbps, ...(caps ? { build: caps } : {}) }), [files, media, skipEdits, preset, effective, audio, keepSubs, maxHeight, rateMode, targetMB, audioKbps, caps])
  const toRun = rowsToRun(rows)
  const adv = useMemo(() => advancedVisibility(rows, effective, preset), [rows, effective, preset])
  // Rough size at the chosen bitrates, for the files that will run. Only shown in bitrate mode.
  const known = toRun.filter((r) => r.info?.durationSec != null)
  const estimate = known.reduce((sum, r) => sum + estimateBytes(r.info!.durationSec!, videoKbps, audioKbps), 0)
  const sizeTotal = rateMode === 'size' ? sizeEstimate(rows) : null // the same per-file sums the jobs use
  const startHint = startHintFor({ rows, outputDir, format: effective, preset, ...(caps ? { caps } : {}) })
  const canStart = startHint === null && !busy
  // The settings exactly as a real job would use them. The preview encodes a sample with these.
  const currentOptions: ConvertOptions = { preset, container: effective, rateMode, crf, videoKbps: clampKbps(videoKbps, VIDEO_KBPS), targetMB: clampTargetMB(targetMB), audioKbps, speed, audio, keepSubs, maxHeight }
  // Saved presets. The chip of the last applied preset stays highlighted while it exists; "(changed)" shows once anything differs from what was applied.
  const presetList = settings.convertPresets
  const appliedId = applied && presetList.some((p) => p.id === applied.id) ? applied.id : null
  const changed = applied !== null && appliedId !== null && !sameOptions(currentOptions, applied.options)
  const applySaved = (p: SavedPreset) => {
    const r = applyPreset(p.options, caps) // same format fallback as the Goal buttons and the format list
    const o = r.options
    if (o.preset !== preset) setSkipEdits({}) // the same reset choosePreset does when the goal changes
    setPreset(o.preset); setContainer(o.container); setRateMode(o.rateMode); setCrf(o.crf); setVideoKbps(o.videoKbps); setTargetMB(o.targetMB); setTargetMBNote(null)
    setAudioKbps(o.audioKbps); setSpeed(o.speed); setAudio(o.audio); setKeepSubs(o.keepSubs); setMaxHeight(o.maxHeight)
    setApplied({ id: p.id, options: o }); setPresetNotice(r.notice ? { id: p.id, text: r.notice } : null)
  }
  /** Short reason the Preview button is off for a file, or null when it can be used. Works for every format that re-encodes the video. */
  const previewBlock = (info: MediaInfo | null | undefined, plan: ConversionPlan | null): string | null => {
    if (info === undefined) return 'Reading…'
    if (info === null) return 'Unreadable'
    if (!info.video) return 'No video'
    if (plan?.error) return 'Not possible'
    if (info.durationSec === null) return 'Length unknown'
    if (plan?.video?.action === 'copy') return 'Not re-encoded'
    return null
  }

  const setOutputDir = (d: string) => { void update({ defaultOutputDir: d }) }
  const addPaths = async (paths: string[]) => {
    if (!paths.length) return
    try {
      const r = await window.cuebind.files.scan(paths)
      setFiles((f) => [...new Set([...f, ...r.videos])].sort(natural))
      setNotice(r.videos.length === 0 ? { queued: 0, warnings: [noFilesMessage()], errors: [] } : null)
    } catch { setNotice({ queued: 0, warnings: [], errors: ['Cuebind could not read those files or folders.'] }) }
  }
  const choosePreset = (p: ConvertPreset) => {
    setPreset(p); setCrf(DEFAULT_CRF[p]); setAudioKbps(DEFAULT_AUDIO_KBPS[p]); setSkipEdits({})
    setContainer((c) => pickFormat(c, p, caps)) // e.g. AVI cannot hold H.265, so Smaller file moves to MKV
  }

  const start = async () => {
    setBusy(true); setNotice(null)
    try {
      const res = await window.cuebind.convert.enqueue({ preset, container: effective, rateMode, crf, videoKbps: clampKbps(videoKbps, VIDEO_KBPS), targetMB: clampTargetMB(targetMB), audioKbps, speed, audio, keepSubs, maxHeight, outputDir, inputs: toRun.map((r) => r.path), trashOriginals })
      // Nothing queued, nothing to say: the person pressed Cancel in the Recycle Bin confirmation.
      if (res.queued === 0 && res.errors.length === 0 && res.warnings.length === 0) return
      if (res.queued > 0 && res.errors.length === 0 && res.warnings.length === 0) onQueued()
      else setNotice(res)
    } catch { setNotice(FAILED) }
    finally { setBusy(false) }
  }

  return (
    <DropZone onPaths={addPaths}>
      <div className="page">
        <div className="row">
          <h1>Convert & Compress</h1>
          <div className="actions">
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('media'))}><FilePlus2 size={16} /> Add files</button>
            <button className="btn" onClick={async () => addPaths(await window.cuebind.files.pick('folder'))}><FolderPlus size={16} /> Add folder</button>
            {files.length > 0 && <button className="btn ghost" onClick={() => { setFiles([]); setSkipEdits({}); setNotice(null) }}><Trash2 size={16} /> Clear</button>}
          </div>
        </div>

        {files.length === 0 ? (
          <EmptyState icon={<FileVideo size={36} />} title="Drop videos here to get started" hint="Shrink files with H.265, or change the format." />
        ) : (
          <FileTable thumbs={settings.showThumbnails ? thumbs : undefined} onRemove={(p) => setFiles((f) => f.filter((x) => x !== p))}
            rows={rows.map((r) => {
              const block = previewBlock(r.info, r.plan)
              return {
                path: r.path, info: r.info,
                note: r.plan && !r.skip ? <PlanLine plan={r.plan} sizeNote={r.sizeNote} /> : undefined,
                extra: (
                  <>
                    {r.reason && (
                      <label className="skip">
                        <input type="checkbox" checked={r.skip} onChange={(e) => setSkipEdits((s) => ({ ...s, [r.path]: e.target.checked }))} />
                        <span className={r.skip ? 'status warn' : 'muted small'}>{r.reason}{r.skip ? ' · skipping' : ''}</span>
                      </label>
                    )}
                    {block && <span className="muted small">{block}</span>}
                    <button className="btn ghost" disabled={block !== null || preview !== null || estimating}
                      title={block === 'Not re-encoded' ? 'These settings only copy the video, so there is nothing to compare.' : block ?? (preview !== null ? 'Close the current preview first.' : estimating ? 'Wait for the savings estimate to finish, or cancel it.' : 'Encode a 15 second sample with the current settings')}
                      onClick={() => setPreview({ path: r.path, options: currentOptions })}>Preview</button>
                  </>
                )
              }
            })} />
        )}
        {preview && <PreviewPanel path={preview.path} options={preview.options} currentOptions={currentOptions} onRunningChange={setPreviewRunning} onClose={() => setPreview(null)} />}

        <div className="panel">
          <PresetBar current={currentOptions} appliedId={appliedId} changed={changed} notice={presetNotice && presetNotice.id === appliedId && !changed ? presetNotice.text : null}
            onApply={applySaved} onSaved={(id) => setApplied({ id, options: normalizePresetOptions(currentOptions) })} />
          <strong>Goal</strong>
          <PresetPicker value={preset} onChange={choosePreset} />
          <strong>Convert to</strong>
          <FormatPicker choices={choices} value={effective} onChange={setContainer} />
          <OutputFolderPicker value={outputDir} onChange={setOutputDir} />

          <button className="link" onClick={() => setShowAdv(!showAdv)} aria-expanded={showAdv}>
            {showAdv ? <ChevronDown size={16} /> : <ChevronRight size={16} />} Advanced
          </button>
          {showAdv && (
            <div className="advanced">
              {!adv.videoQuality && <p className="muted small">With these settings the video is copied as it is, so there are no video quality options.</p>}
              {adv.videoQuality && (<>
              <div className="adv-row">
                <span>Video quality <span className="muted small">only applies when the video is re-encoded</span></span>
                <div className="segmented" role="radiogroup" aria-label="Video quality mode">
                  <button role="radio" aria-checked={rateMode === 'crf'} className={rateMode === 'crf' ? 'active' : ''} onClick={() => setRateMode('crf')}>Quality (CRF)</button>
                  <button role="radio" aria-checked={rateMode === 'bitrate'} className={rateMode === 'bitrate' ? 'active' : ''} onClick={() => setRateMode('bitrate')}>Target bitrate</button>
                  <button role="radio" aria-checked={rateMode === 'size'} className={rateMode === 'size' ? 'active' : ''} onClick={() => setRateMode('size')}>Target file size</button>
                </div>
              </div>
              {rateMode === 'crf' ? (
                <label className="adv-row">
                  <span>Quality (CRF) <span className="muted small">lower = better quality, bigger file</span></span>
                  <span className="slider"><input type="range" min={CRF_RANGE.min} max={CRF_RANGE.max} value={crf} onChange={(e) => setCrf(Number(e.target.value))} /><b>{crf}</b></span>
                </label>
              ) : rateMode === 'bitrate' ? (
                <div className="adv-col">
                  <label className="adv-row">
                    <span>Video bitrate <span className="muted small">average, in kbit/s. Higher = better quality, bigger file</span></span>
                    <span className="slider">
                      <input type="number" className="num" min={VIDEO_KBPS.min} max={VIDEO_KBPS.max} step={100} value={videoKbps}
                        onChange={(e) => setVideoKbps(Number(e.target.value))} onBlur={() => setVideoKbps(clampKbps(videoKbps, VIDEO_KBPS))} aria-label="Video bitrate in kilobits per second" />
                      <span className="muted small">kbps</span>
                    </span>
                  </label>
                  <div className="quick">
                    {VIDEO_QUICK_PICKS.map((k) => <button key={k} className={videoKbps === k ? 'chip active' : 'chip'} onClick={() => setVideoKbps(k)}>{k >= 1000 ? `${k / 1000} Mbps` : `${k} kbps`}</button>)}
                  </div>
                  {known.length > 0 && <p className="muted small">About {formatBytes(estimate)} for {known.length === 1 ? 'this file' : `these ${known.length} files`} at this bitrate. The real size can differ a little, and files that are only copied are not affected.</p>}
                </div>
              ) : (
                <div className="adv-col">
                  <label className="adv-row">
                    <span>Target file size <span className="muted small">for each video, from {TARGET_MB.min} to {TARGET_MB.max.toLocaleString('en-US')} MB</span></span>
                    <span className="slider">
                      <input type="number" className="num" min={TARGET_MB.min} max={TARGET_MB.max} step={1} value={targetMB}
                        onChange={(e) => { setTargetMB(Number(e.target.value)); setTargetMBNote(null) }}
                        onBlur={() => { const c = checkTargetMB(targetMB); setTargetMB(c.value); setTargetMBNote(c.message) }} aria-label="Target file size in megabytes" />
                      <span className="muted small">MB</span>
                    </span>
                  </label>
                  <div className="quick">
                    {SIZE_QUICK_PICKS.map((m) => <button key={m} className={targetMB === m ? 'chip active' : 'chip'} onClick={() => { setTargetMB(m); setTargetMBNote(null) }}>{m} MB</button>)}
                  </div>
                  {targetMBNote && <p className="warn-text small">{targetMBNote}</p>}
                  <p className="muted small">Files may land a little over or under the target.</p>
                  {sizeTotal && <p className="muted small">About {formatBytesDecimal(sizeTotal.bytes)} in total for {sizeTotal.files === 1 ? 'this file' : `these ${sizeTotal.files} files`}. Files that are only copied are not affected, and files already under the target are skipped.</p>}
                </div>
              )}
              </>)}
              {adv.resolution && (
                <div className="adv-col">
                  <label className="adv-row">
                    <span>Resolution <span className="muted small">only makes videos smaller, never bigger</span></span>
                    <select value={maxHeight ?? ''} onChange={(e) => setMaxHeight(e.target.value === '' ? null : (Number(e.target.value) as MaxHeight))} aria-label="Resolution">
                      <option value="">Keep original</option>
                      {MAX_HEIGHT_CHOICES.map((h) => <option key={h} value={h}>{h}p</option>)}
                    </select>
                  </label>
                  {maxHeight !== null && <p className="muted small">Videos whose shorter side is bigger than {maxHeight} pixels are shrunk to it, so a phone video held upright counts the same as a wide one. Smaller videos are left alone. A video that would have been copied is re-encoded when it is shrunk.</p>}
                </div>
              )}
              {adv.audioBitrate && <label className="adv-row">
                <span>Audio bitrate <span className="muted small">used when audio is converted</span></span>
                <select value={audioKbps} onChange={(e) => setAudioKbps(Number(e.target.value))} disabled={audio === 'copy'}>
                  {AUDIO_CHOICES.filter((k) => k >= AUDIO_KBPS.min && k <= AUDIO_KBPS.max).map((k) => <option key={k} value={k}>{k} kbps</option>)}
                </select>
              </label>}
              {adv.speed && <label className="adv-row">
                <span>Encoding speed <span className="muted small">slower = smaller file</span></span>
                <select value={speed} onChange={(e) => setSpeed(e.target.value as X265Speed)}>{SPEEDS.map((s) => <option key={s}>{s}</option>)}</select>
              </label>}
              <label className="adv-row">
                <span>Audio</span>
                <select value={audio} onChange={(e) => setAudio(e.target.value as AudioMode)}>
                  <option value="auto">{adv.audioAutoLabel}</option>
                  <option value="copy">Always keep as is</option>
                  <option value="aac">{adv.audioAllLabel}</option>
                </select>
              </label>
              {adv.subtitles
                ? <label className="adv-row"><span>Keep subtitles when possible</span><input type="checkbox" checked={keepSubs} onChange={(e) => setKeepSubs(e.target.checked)} /></label>
                : <p className="muted small">{FORMATS[effective].label} cannot hold subtitles. Choose MKV to keep them.</p>}
            </div>
          )}

          {notice && (
            <div className="notice">
              {notice.queued > 0 && <p>{notice.queued} job(s) added to the queue.</p>}
              {notice.errors.map((m) => <p key={m} className="bad small">{m}</p>)}
              {notice.warnings.map((m) => <p key={m} className="warn-text small">{m}</p>)}
              {notice.queued > 0 && <button className="btn" onClick={onQueued}>Go to queue</button>}
            </div>
          )}
          {startHint && <p className="warn-text small"><Info size={14} /> {startHint}</p>}
          <EstimatePanel rows={rows} files={files} skipEdits={skipEdits} options={currentOptions} previewRunning={previewRunning} onRunningChange={setEstimating} />
          <label className="skip">
            <input type="checkbox" checked={trashOriginals} onChange={(e) => setTrashOriginals(e.target.checked)} />
            <span>Move originals to the Recycle Bin after each file succeeds</span>
          </label>
          {trashOriginals && (
            <p className="warn-text small"><Info size={14} /> Each original is moved only after its new file has been checked, so you can still restore it from the Recycle Bin. With Smaller file, an original is kept when the new file is not smaller. Files on a network location are left alone. This is off again the next time Cuebind starts.</p>
          )}
          <div className="row">
            <span className="muted small">{runSummary(rows)}</span>
            <button className="btn primary" disabled={!canStart} onClick={start}><Play size={16} /> Start</button>
          </div>
        </div>
      </div>
    </DropZone>
  )
}
