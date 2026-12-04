import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { formatApproxDuration } from '@shared/preview'
import { fileName } from '@shared/matcher'
import type { ConvertOptions, PreviewResult } from '@shared/types'
import { formatBytes } from '../format'

type State = { kind: 'running'; percent: number | null } | { kind: 'done'; result: PreviewResult }

/** True while any job is running or waiting in the queue (the preview is allowed then, but slower). */
function useQueueBusy(): boolean {
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const apply = (jobs: { status: string }[]) => setBusy(jobs.some((j) => j.status === 'running'))
    void window.cuebind.queue.list().then(apply).catch(() => {})
    return window.cuebind.queue.onUpdate(apply)
  }, [])
  return busy
}

interface Props {
  path: string
  /** The settings in force when Preview was clicked. */
  options: ConvertOptions
  /** The settings now: if they differ from `options`, the result is marked as out of date. */
  currentOptions: ConvertOptions
  /** Tells the page when a test encode is running, so it can keep the batch estimate from starting at the same time. */
  onRunningChange?: (running: boolean) => void
  onClose: () => void
}

/** Inline result of a test encode: progress with Cancel, then the two frames, a Flip toggle and the numbers. */
export function PreviewPanel({ path, options, currentOptions, onRunningChange, onClose }: Props) {
  const [state, setState] = useState<State>({ kind: 'running', percent: 0 })
  const [flip, setFlip] = useState(false)
  const [showCompressed, setShowCompressed] = useState(true)
  const id = useRef(`pv-${Date.now()}-${Math.random().toString(36).slice(2)}`).current
  const queueBusy = useQueueBusy()

  useEffect(() => {
    let alive = true
    onRunningChange?.(true)
    const off = window.cuebind.preview.onProgress((p) => { if (alive && p.id === id) setState({ kind: 'running', percent: p.percent }) })
    window.cuebind.preview.start(id, path, options)
      .then((r) => { if (alive) setState({ kind: 'done', result: r }) })
      .catch(() => { if (alive) setState({ kind: 'done', result: { ok: false, cancelled: false, message: 'The preview could not be made. Please try again.' } }) })
      .finally(() => { if (alive) onRunningChange?.(false) })
    // Closing the panel (or leaving the page) stops the encode and discards everything.
    return () => { alive = false; off(); void window.cuebind.preview.cancel(id); onRunningChange?.(false) }
  }, [id, path, options])

  const stale = JSON.stringify(options) !== JSON.stringify(currentOptions)
  const result = state.kind === 'done' ? state.result : null

  return (
    <div className="panel previewpanel" role="region" aria-label="Preview">
      <div className="row">
        <strong>Preview: {fileName(path)}</strong>
        <button className="icon-btn" onClick={onClose} aria-label="Close preview"><X size={14} /></button>
      </div>

      {state.kind === 'running' && (
        <div className="previewrun">
          <span className="small">Encoding a 15 second sample with your current settings…</span>
          <div className="row">
            <progress className="pbar" max={100} value={state.percent ?? undefined} aria-label="Preview progress" />
            <button className="btn" onClick={() => { void window.cuebind.preview.cancel(id) }}>Cancel</button>
          </div>
          {queueBusy && <span className="muted small">A job is running in the queue, so this will be slower than usual.</span>}
        </div>
      )}

      {result && !result.ok && <p className={result.cancelled ? 'muted small' : 'bad small'}>{result.cancelled ? 'Preview cancelled.' : result.message}</p>}

      {result?.ok && (
        <>
          {result.originalFrame && result.compressedFrame && (<>
          <div className="row">
            <div className="segmented" role="group" aria-label="Compare">
              <button aria-pressed={!flip} className={!flip ? 'active' : ''} onClick={() => setFlip(false)}>Side by side</button>
              <button aria-pressed={flip} className={flip ? 'active' : ''} onClick={() => setFlip(true)}>Flip</button>
            </div>
            {flip && <button className="btn" onClick={() => setShowCompressed((v) => !v)}>Show {showCompressed ? 'original' : 'compressed'}</button>}
          </div>
          {!flip ? (
            <div className="frames">
              <figure><img src={result.originalFrame} alt="Original frame" /><figcaption className="small">Original</figcaption></figure>
              <figure><img src={result.compressedFrame} alt="Compressed frame" /><figcaption className="small">Compressed</figcaption></figure>
            </div>
          ) : (
            <figure className="frames single">
              <img src={showCompressed ? result.compressedFrame : result.originalFrame} alt={showCompressed ? 'Compressed frame' : 'Original frame'} onClick={() => setShowCompressed((v) => !v)} />
              <figcaption className="small">{showCompressed ? 'Compressed' : 'Original'} (click the picture to flip)</figcaption>
            </figure>
          )}
          </>)}
          <dl className="stats">
            <dt>Sample</dt>
            <dd>{formatBytes(result.stats.sampleOutBytes)} compressed, from about {formatBytes(result.stats.originalSampleBytes)} originally ({Math.round(result.stats.sampleSec)} s)</dd>
            <dt>Whole file</dt>
            <dd>about {formatBytes(result.stats.estimatedBytes)}{result.stats.percentSaved !== null && (
              result.stats.percentSaved >= 0 ? ` (about ${Math.round(result.stats.percentSaved)}% smaller)` : ` (about ${Math.round(-result.stats.percentSaved)}% bigger)`)}</dd>
            {result.stats.estimatedEncodeSec !== null && (<><dt>Encoding time</dt><dd>{formatApproxDuration(result.stats.estimatedEncodeSec)} for the whole video</dd></>)}
          </dl>
          <p className="muted small">These numbers are a guess from 15 seconds. Real results vary by scene: busy or fast-moving parts compress less than calm ones.</p>
          {result.warnings.map((w) => <p key={w} className="warn-text small">{w}</p>)}
          {stale && <p className="warn-text small">Your settings changed after this preview. Close it and click Preview again to see the new result.</p>}
        </>
      )}
    </div>
  )
}
