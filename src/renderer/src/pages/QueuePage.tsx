import { useEffect, useState } from 'react'
import { Captions, FileVideo, ListChecks } from 'lucide-react'
import type { Job } from '@shared/types'
import { EmptyState } from '../components/EmptyState'
import { JobCard } from '../components/JobCard'

const isActive = (j: Job) => j.status === 'queued' || j.status === 'running'

export function QueuePage({ jobs, onGo }: { jobs: Job[]; onGo: (page: 'subtitles' | 'convert') => void }) {
  const [isDev, setIsDev] = useState(false)
  useEffect(() => { void window.cuebind.getAppInfo().then((i) => setIsDev(!i.isPackaged)) }, [])

  const active = jobs.filter(isActive)
  const hasFinished = jobs.some((j) => !isActive(j))
  const count = (s: Job['status']) => jobs.filter((j) => j.status === s).length
  const summary = [
    count('running') + count('queued') > 0 && `${count('running') + count('queued')} in progress`,
    count('done') > 0 && `${count('done')} done`,
    count('failed') > 0 && `${count('failed')} failed`,
    count('cancelled') > 0 && `${count('cancelled')} cancelled`
  ].filter(Boolean).join(' · ')

  // Waiting jobs first, then the running one, so cancelling everything can't let the next job start in between.
  const cancelAll = async () => {
    for (const j of [...active].sort((a, b) => Number(a.status === 'running') - Number(b.status === 'running'))) await window.cuebind.queue.cancel(j.id)
  }

  return (
    <div className="page">
      <div className="row">
        <div>
          <h1>Queue</h1>
          {summary && <p className="muted small">{summary}</p>}
        </div>
        <div className="actions">
          {isDev && <button className="btn ghost" onClick={() => window.cuebind.queue.addTestJob()}>Add test job…</button>}
          {active.length > 1 && <button className="btn ghost" onClick={cancelAll}>Cancel all</button>}
          {hasFinished && <button className="btn ghost" onClick={() => window.cuebind.queue.clearFinished()}>Clear finished</button>}
        </div>
      </div>
      {jobs.length === 0
        ? (
          <EmptyState icon={<ListChecks size={36} />} title="Nothing in the queue" hint="Jobs you start from any page will show up here.">
            <button className="btn" onClick={() => onGo('subtitles')}><Captions size={16} /> Add subtitles</button>
            <button className="btn" onClick={() => onGo('convert')}><FileVideo size={16} /> Convert or compress</button>
          </EmptyState>
        )
        : jobs.map((j) => <JobCard key={j.id} job={j} />)}
    </div>
  )
}
