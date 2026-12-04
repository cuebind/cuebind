import { useState } from 'react'
import { Ban, Check, Clock, Copy, FolderOpen, Loader2, X } from 'lucide-react'
import type { Job } from '@shared/types'
import { formatBytes, formatBytesDecimal, formatDuration } from '../format'
import { useSettings } from '../useSettings'

const STATUS = {
  queued: { label: 'Waiting', icon: Clock },
  running: { label: 'Working', icon: Loader2 },
  done: { label: 'Done', icon: Check },
  failed: { label: 'Failed', icon: X },
  cancelled: { label: 'Cancelled', icon: Ban }
} as const

export function JobCard({ job }: { job: Job }) {
  const technical = useSettings().settings.showTechnicalDetails // command + full log only when switched on in Settings
  const [showCmd, setShowCmd] = useState(false)
  const [log, setLog] = useState<string | null>(null)
  const { label, icon: Icon } = STATUS[job.status]
  const active = job.status === 'queued' || job.status === 'running'
  const pct = job.progress.percent

  const copyLog = async () => { try { await navigator.clipboard.writeText(log ?? '') } catch { /* clipboard blocked: the text is still selectable */ } }
  const toggleLog = async () => setLog(log === null ? (await window.cuebind.queue.getLog(job.id)) || 'No output was recorded.' : null)

  return (
    <div className="panel job">
      <div className="row">
        <div className="job-title" title={job.title}>{job.title}</div>
        <span className={`badge ${job.status}`}><Icon size={14} className={job.status === 'running' ? 'spin' : ''} /> {label}</span>
      </div>

      {job.status === 'running' && (
        <>
          <div className={pct === null ? 'bar indeterminate' : 'bar'}><div style={{ width: `${pct ?? 100}%` }} /></div>
          <div className="muted small">
            {pct !== null && `${pct.toFixed(0)}%`}
            {job.progress.speed !== null && ` · ${job.progress.speed.toFixed(1)}× speed`}
            {job.progress.etaSec !== null && ` · about ${formatDuration(job.progress.etaSec)} left`}
          </div>
        </>
      )}
      {job.targetBytes !== undefined && job.status !== 'failed' && job.status !== 'cancelled' && (() => {
        // Target file size: MB here means 1,000,000 bytes, the same unit the target was typed in.
        const over = job.status === 'done' && job.outputSize !== null && job.outputSize > job.targetBytes
        return (
          <div className={over ? 'small warn-text' : 'muted small'}>
            Target {formatBytesDecimal(job.targetBytes)}
            {job.status === 'done' && job.outputSize !== null && ` · result ${formatBytesDecimal(job.outputSize)}`}
            {over && ' · over the target'}
          </div>
        )
      })()}
      {job.status === 'done' && (
        <div className="muted small">
          {job.targetBytes !== undefined ? `${formatBytesDecimal(job.inputSize)} → ${formatBytesDecimal(job.outputSize)}` : `${formatBytes(job.inputSize)} → ${formatBytes(job.outputSize)}`}
          {job.showSavings && job.inputSize && job.outputSize !== null && (() => {
            const pct = Math.round((1 - job.outputSize / job.inputSize) * 100)
            return <b className={pct >= 0 ? 'ok' : 'warn-text'}> · {pct >= 0 ? `${pct}% smaller` : `${-pct}% larger than the original`}</b>
          })()}
        </div>
      )}
      {job.originalNote && job.originalStatus !== null && (
        // Text, not only colour: the note says what happened to the original file.
        <div className={job.originalStatus === 'failed' ? 'small warn-text' : 'muted small'}>{job.originalNote}</div>
      )}
      {job.error && <div className="bad">{job.error}</div>}

      <div className="actions">
        {active && <button className="btn" onClick={() => window.cuebind.queue.cancel(job.id)}>Cancel</button>}
        {technical && <button className="btn ghost" onClick={() => setShowCmd(!showCmd)}>{showCmd ? 'Hide command' : 'Show command'}</button>}
        {job.status === 'done' && <button className="btn ghost" onClick={() => window.cuebind.queue.reveal(job.id)}><FolderOpen size={14} /> Show in folder</button>}
        {technical && (job.status === 'failed' || job.status === 'done' || job.status === 'cancelled') && (
          <button className="btn ghost" onClick={toggleLog}>{log === null ? 'Details' : 'Hide details'}</button>
        )}
        {!(job.status === 'running') && <button className="btn ghost" onClick={() => window.cuebind.queue.remove(job.id)}>Remove</button>}
      </div>
      {technical && showCmd && <pre className="mono block">{job.command}</pre>}
      {technical && log !== null && (
        <>
          <pre className="mono block">{log}</pre>
          <div className="actions"><button className="btn ghost" onClick={copyLog}><Copy size={14} /> Copy details</button></div>
        </>
      )}
    </div>
  )
}
