import { useEffect, useMemo, useRef, useState } from 'react'
import { Calculator } from 'lucide-react'
import {
  NO_SAMPLE_FILE_MESSAGE, SAMPLE_HINT, STALE_NOTE, describeEstimate, estimateBatch, estimateKey, pickRepresentative, sampleRatio, willReencode, type BatchEstimate
} from '@shared/batchEstimate'
import type { ConvertRow } from '@shared/convertView'
import { fileName } from '@shared/matcher'
import type { ConvertOptions } from '@shared/types'

interface Props {
  rows: ConvertRow[]
  files: string[]
  skipEdits: Record<string, boolean>
  /** The settings exactly as a real job would use them. */
  options: ConvertOptions
  /** A per-file Preview is encoding right now. */
  previewRunning: boolean
  /** Tells the page when the sample is encoding, so the per-file Preview buttons can switch off. */
  onRunningChange: (running: boolean) => void
}

type Stored = { key: string; estimate: BatchEstimate }

/**
 * "Estimated savings" above Start.
 * Target bitrate and Target file size are plain maths, so their numbers are shown at once and are always current.
 * Quality (CRF) needs a test: an explicit button encodes a 15 second sample of one file (costs CPU, so it is never automatic).
 * The result is kept under a key made of the files and every option; when the key changes the old numbers stay but are greyed
 * and labelled out of date, so a stale number never looks current.
 */
export function EstimatePanel({ rows, files, skipEdits, options, previewRunning, onRunningChange }: Props) {
  const [stored, setStored] = useState<Stored | null>(null)
  const [running, setRunning] = useState<{ path: string; percent: number | null } | null>(null)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const idRef = useRef<string | null>(null)

  const key = useMemo(() => estimateKey({ files, skipEdits, options }), [files, skipEdits, options])
  const rep = useMemo(() => pickRepresentative(rows), [rows])
  const reading = rows.some((r) => r.info === undefined)
  const toEncode = rows.filter(willReencode).length
  const mode = options.rateMode

  // Leaving the page for good (or clearing the list into an unmounted page) stops a running sample.
  useEffect(() => () => { if (idRef.current) void window.cuebind.preview.cancel(idRef.current) }, [])

  // Plain-maths modes: instant and always current.
  const instant = useMemo(
    () => (mode === 'crf' ? null : estimateBatch({ rows, ratio: null, mode, videoKbps: options.videoKbps, audioKbps: options.audioKbps })),
    [rows, mode, options.videoKbps, options.audioKbps]
  )
  // Quality mode with nothing to re-encode needs no test either: everything stays as it is.
  const unchanged = useMemo(() => (mode === 'crf' && !reading && toEncode === 0 ? estimateBatch({ rows, ratio: null, mode: 'crf' }) : null), [rows, mode, toEncode, reading])

  const run = async () => {
    if (!rep || running || previewRunning) return
    const id = `est-${Date.now()}-${Math.random().toString(36).slice(2)}`
    idRef.current = id
    const startKey = key, startRows = rows, startPath = rep.path
    setMessage(null); setRunning({ path: startPath, percent: 0 }); onRunningChange(true)
    const off = window.cuebind.preview.onProgress((p) => { if (p.id === id) setRunning({ path: startPath, percent: p.percent }) })
    try {
      const r = await window.cuebind.preview.start(id, startPath, options, { frames: false })
      if (!r.ok) setMessage({ text: r.cancelled ? 'Estimate cancelled.' : r.message, bad: !r.cancelled })
      else {
        const ratio = sampleRatio(r.stats)
        const estimate = ratio === null ? null : estimateBatch({ rows: startRows, ratio, mode: 'crf', basedOn: startPath })
        if (estimate) setStored({ key: startKey, estimate })
        else setMessage({ text: 'Cuebind could not work out an estimate from that test.', bad: true })
      }
    } catch { setMessage({ text: 'The estimate could not be made. Please try again.', bad: true }) }
    finally { off(); idRef.current = null; setRunning(null); onRunningChange(false) }
  }
  const cancel = () => { if (idRef.current) void window.cuebind.preview.cancel(idRef.current) }

  if (rows.length === 0) return null

  /** Why the button is off, or null. */
  const blocked = reading ? 'Reading your files…' : previewRunning ? 'A preview is running. Wait for it or close it first.' : !rep ? NO_SAMPLE_FILE_MESSAGE : null
  const shown = mode === 'crf' ? (unchanged ?? stored?.estimate ?? null) : instant
  const stale = mode === 'crf' && !unchanged && stored !== null && stored.key !== key
  const showButton = mode === 'crf' && !unchanged && !running && (stored === null || stale)
  const text = shown ? describeEstimate(shown) : null

  return (
    <div className="estimate" role="region" aria-label="Estimated savings">
      <div className="row">
        <strong>Estimated savings</strong>
        {showButton && <button className="btn" disabled={blocked !== null} onClick={run}><Calculator size={16} /> {stale ? 'Re-run' : 'Estimate savings'}</button>}
      </div>
      {showButton && <span className="muted small">{SAMPLE_HINT}</span>}
      {showButton && blocked && <span className="warn-text small">{blocked}</span>}

      {running && (
        <div className="previewrun">
          <span className="small">Encoding a 15 second sample of {fileName(running.path)}…</span>
          <div className="row">
            <progress className="pbar" max={100} value={running.percent ?? undefined} aria-label="Estimate progress" />
            <button className="btn" onClick={cancel}>Cancel</button>
          </div>
        </div>
      )}

      {message && <p className={message.bad ? 'bad small' : 'muted small'}>{message.text}</p>}

      {text && (
        <div className={stale ? 'estimate-result stale' : 'estimate-result'} aria-live="polite">
          {stale && <p className="warn-text small">{STALE_NOTE}.</p>}
          <p className={text.larger && !stale ? 'warn-text' : undefined}>{text.headline}</p>
          {text.notes.length > 0 && <p className="small">{text.notes.join(' ')}</p>}
        </div>
      )}
    </div>
  )
}
