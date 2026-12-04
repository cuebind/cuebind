import type { Job } from './types'
import { formatBytes } from './format'

/** What happened since the queue was last idle. Used for the "queue finished" notification. */
export interface BatchSummary {
  done: number
  failed: number
  cancelled: number
  /** Unique folders that received at least one finished file (in order of first appearance). */
  outputDirs: string[]
  /** Net bytes saved by compress jobs (input minus output). 0 if nothing was saved. */
  savedBytes: number
  /** Originals moved to the Recycle Bin by jobs that finished. */
  originalsMoved: number
}

/** Folder part of a Windows or POSIX path (no node:path here: this file is also used by the renderer). */
export function dirOfPath(p: string): string {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  return i > 0 ? p.slice(0, i) : p
}

type JobLike = Pick<Job, 'status' | 'outputPath' | 'showSavings' | 'inputSize' | 'outputSize'> & { originalStatus?: Job['originalStatus'] }

export function summarizeBatch(jobs: JobLike[]): BatchSummary {
  const s: BatchSummary = { done: 0, failed: 0, cancelled: 0, outputDirs: [], savedBytes: 0, originalsMoved: 0 }
  let saved = 0
  for (const j of jobs) {
    if (j.status === 'failed') s.failed++
    else if (j.status === 'cancelled') s.cancelled++
    else if (j.status === 'done') {
      s.done++
      if (j.originalStatus === 'trashed') s.originalsMoved++
      const dir = dirOfPath(j.outputPath)
      if (!s.outputDirs.includes(dir)) s.outputDirs.push(dir)
      if (j.showSavings && j.inputSize !== null && j.outputSize !== null) saved += j.inputSize - j.outputSize
    }
  }
  s.savedBytes = Math.max(0, saved)
  return s
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Text for the Windows notification, or null when there is nothing worth announcing (e.g. everything was cancelled). */
export function notificationText(s: BatchSummary): { title: string; body: string } | null {
  if (s.done > 0 && s.failed === 0) {
    const saved = s.savedBytes > 0 ? ` Saved ${formatBytes(s.savedBytes)}.` : ''
    const moved = s.originalsMoved > 0 ? ` ${plural(s.originalsMoved, 'original', 'originals')} moved to the Recycle Bin.` : ''
    return { title: 'Cuebind: all done', body: `${plural(s.done, 'file', 'files')} finished.${saved}${moved}` }
  }
  if (s.done > 0) {
    return { title: 'Cuebind: finished with problems', body: `${s.done} finished, ${s.failed} failed. Open Cuebind for details.` }
  }
  if (s.failed > 0) {
    return { title: 'Cuebind: jobs failed', body: `${plural(s.failed, 'job', 'jobs')} failed. Open Cuebind to see why.` }
  }
  return null
}
